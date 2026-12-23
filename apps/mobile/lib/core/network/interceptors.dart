import 'dart:math';

import 'package:dio/dio.dart';
import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/error_mapper.dart';
import 'package:nova_app/core/network/token_manager.dart';
import 'package:nova_app/core/storage/token_store.dart';
import 'package:nova_app/core/utils/app_logger.dart';

/// Keys of `RequestOptions.extra` used by the interceptors.
abstract final class ApiExtras {
  /// `false` ⇒ public call: no bearer token, no refresh-on-401.
  static const authenticated = 'nova.authenticated';

  /// Set on the single automatic retry after a successful refresh.
  static const retried = 'nova.retried';

  /// The access token a request was sent with (to detect already-rotated tokens).
  static const sentAccessToken = 'nova.sentAccessToken';

  /// Start timestamp (ms) for latency logging.
  static const startedAt = 'nova.startedAt';
}

/// Header carrying the per-request correlation id.
const requestIdHeader = 'x-request-id';

/// Adds a random `x-request-id` (UUID v4 format) to every request.
class RequestIdInterceptor extends Interceptor {
  /// Creates the interceptor; inject [random] for deterministic ids in tests.
  RequestIdInterceptor({Random? random}) : _random = random ?? Random.secure();

  final Random _random;

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    options.headers.putIfAbsent(requestIdHeader, _uuidV4);
    handler.next(options);
  }

  String _uuidV4() {
    final bytes = List<int>.generate(16, (_) => _random.nextInt(256));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
    return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
        '${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
  }
}

/// Sends the app language so the API localises category names and errors.
class LanguageInterceptor extends Interceptor {
  /// [languageCode] is evaluated per request (the user may switch language).
  LanguageInterceptor(this.languageCode);

  /// Current UI language code (`en`, `ar`).
  final String Function() languageCode;

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    options.headers['Accept-Language'] = languageCode();
    handler.next(options);
  }
}

/// Bearer authentication with **single-flight refresh on 401**.
///
/// * Adds `Authorization: Bearer <access>` unless the request is flagged
///   `ApiExtras.authenticated == false`.
/// * On 401 it asks [TokenManager.refreshAfterUnauthorized] (one network call
///   for any number of concurrent 401s) and replays the request exactly once.
/// * If the refresh is rejected the session is wiped (see [TokenManager]) and
///   the request fails with `UnauthorizedFailure(sessionExpired: true)`.
/// * 403 `ACCOUNT_SUSPENDED/BANNED` is reported through
///   [TokenManager.reportRestricted] so the app can re-check `/me`.
/// * 403 `ACCOUNT_PENDING_VERIFICATION/ACCOUNT_RESTRICTED` (read-only
///   accounts) go through [TokenManager.reportAccountState]: the session
///   stays, only the cached status is refreshed.
/// * 401 `MFA_REQUIRED/MFA_INVALID` are business answers about a second
///   factor and are passed on without a refresh.
class AuthInterceptor extends Interceptor {
  /// [retryDio] must be the Dio instance the interceptor is installed on.
  AuthInterceptor({required this.tokens, required this.retryDio});

  /// Token cache + refresh coordinator.
  final TokenManager tokens;

  /// Used to replay the failed request.
  final Dio retryDio;

  @override
  Future<void> onRequest(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    if (_isPublic(options)) return handler.next(options);
    final current = await tokens.read();
    if (current != null) {
      options.headers['Authorization'] = 'Bearer ${current.accessToken}';
      options.extra[ApiExtras.sentAccessToken] = current.accessToken;
    }
    handler.next(options);
  }

  @override
  Future<void> onError(
    DioException err,
    ErrorInterceptorHandler handler,
  ) async {
    final request = err.requestOptions;
    final status = err.response?.statusCode;

    if (status == 403 && !_isPublic(request)) {
      final envelope = ApiErrorEnvelope.tryParse(err.response?.data);
      final code = envelope?.code;
      if (code == ApiErrorCode.accountSuspended ||
          code == ApiErrorCode.accountBanned) {
        tokens.reportRestricted(banned: code == ApiErrorCode.accountBanned);
      } else if (code == ApiErrorCode.accountPendingVerification ||
          code == ApiErrorCode.accountRestricted) {
        // Read-only states: the session stays; only `/me` must be re-read.
        tokens.reportAccountState(
          restrictionReason: code == ApiErrorCode.accountRestricted
              ? envelope?.reason
              : null,
        );
      }
      return handler.next(err);
    }

    if (status != 401 || _isPublic(request) || _alreadyRetried(request)) {
      return handler.next(err);
    }
    final code = ApiErrorEnvelope.tryParse(err.response?.data)?.code;
    // These 401s are business answers about a second factor, not an expired
    // access token: refreshing and replaying would only burn a refresh token.
    if (code == ApiErrorCode.invalidCredentials ||
        code == ApiErrorCode.refreshTokenReused ||
        code == ApiErrorCode.mfaRequired ||
        code == ApiErrorCode.mfaInvalid) {
      return handler.next(err);
    }

    final TokenPair fresh;
    try {
      fresh = await tokens.refreshAfterUnauthorized(
        rejectedAccessToken:
            request.extra[ApiExtras.sentAccessToken] as String?,
      );
    } on AppFailure catch (failure) {
      AppLogger.debug('token refresh failed: ${failure.runtimeType}');
      return handler.reject(
        DioException(
          requestOptions: request,
          response: err.response,
          type: err.type,
          error: failure,
        ),
      );
    }

    request.headers['Authorization'] = 'Bearer ${fresh.accessToken}';
    request.extra[ApiExtras.retried] = true;
    request.extra[ApiExtras.sentAccessToken] = fresh.accessToken;
    try {
      handler.resolve(await retryDio.fetch<Object?>(request));
    } on DioException catch (retryError) {
      handler.next(retryError);
    }
  }

  bool _isPublic(RequestOptions options) =>
      options.extra[ApiExtras.authenticated] == false;

  bool _alreadyRetried(RequestOptions options) =>
      options.extra[ApiExtras.retried] == true;
}

/// Debug-only request log: method, path, status, latency, request id.
/// Never logs headers, query strings or bodies (tokens/passwords).
class SafeLogInterceptor extends Interceptor {
  /// Creates the interceptor; [sink] defaults to `AppLogger.debug`.
  SafeLogInterceptor({void Function(String line)? sink})
    : sink = sink ?? _defaultSink;

  /// Destination of log lines.
  final void Function(String line) sink;

  static void _defaultSink(String line) => AppLogger.debug(line, tag: 'http');

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    options.extra[ApiExtras.startedAt] = DateTime.now().millisecondsSinceEpoch;
    handler.next(options);
  }

  @override
  void onResponse(
    Response<Object?> response,
    ResponseInterceptorHandler handler,
  ) {
    sink(_line(response.requestOptions, response.statusCode));
    handler.next(response);
  }

  @override
  void onError(DioException err, ErrorInterceptorHandler handler) {
    final code = ApiErrorEnvelope.tryParse(err.response?.data)?.code;
    sink(
      '${_line(err.requestOptions, err.response?.statusCode)}'
      ' ${err.type.name}${code == null ? '' : ' $code'}',
    );
    handler.next(err);
  }

  String _line(RequestOptions options, int? status) {
    final started = options.extra[ApiExtras.startedAt];
    final took = started is int
        ? ' ${DateTime.now().millisecondsSinceEpoch - started}ms'
        : '';
    final id = options.headers[requestIdHeader];
    return '${options.method} ${_safePath(options.path)} -> ${status ?? '-'}$took'
        '${id == null ? '' : ' [$id]'}';
  }

  /// The request path without query string or fragment: nothing a caller
  /// might append there (ids, tokens, search terms) is ever logged.
  static String _safePath(String path) {
    final end = path.indexOf(RegExp('[?#]'));
    return end < 0 ? path : path.substring(0, end);
  }
}
