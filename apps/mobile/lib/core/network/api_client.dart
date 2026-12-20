import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:nova_app/core/config/app_config.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/error_mapper.dart';
import 'package:nova_app/core/network/interceptors.dart';
import 'package:nova_app/core/network/token_manager.dart';

/// Decoded JSON object.
typedef Json = Map<String, dynamic>;

/// Thin typed wrapper around [Dio] for the PROJECT_NOVA REST API.
///
/// * Base URL, timeouts, `Accept-Language`, `x-request-id`, bearer auth with
///   single-flight refresh and debug logging are configured here.
/// * Every method returns the decoded JSON body (`Map`, `List` or `null`) and
///   **only ever throws an [AppFailure]** – never a `DioException`.
/// * Pass `authenticated: false` for public endpoints (login, register, …).
///
/// ```dart
/// final json = await api.get('/me');
/// final me = MeView.fromJson(asJsonObject(json));
/// ```
class ApiClient {
  /// Builds the client; [adapter] lets tests inject a fake transport.
  ApiClient({
    required AppConfig config,
    required TokenManager tokens,
    required String Function() languageCode,
    HttpClientAdapter? adapter,
    bool enableLogging = kDebugMode,
    void Function(String line)? logSink,
  }) : dio = _newDio(config, adapter) {
    dio.interceptors.addAll([
      RequestIdInterceptor(),
      LanguageInterceptor(languageCode),
      AuthInterceptor(tokens: tokens, retryDio: dio),
      if (enableLogging) SafeLogInterceptor(sink: logSink),
    ]);
  }

  /// A client that never touches the session (no bearer, no refresh): for
  /// the token refresh call itself, which must not depend on the regular
  /// client (that would make `tokenManager ⇄ apiClient` a provider cycle).
  ApiClient.withoutSession({
    required AppConfig config,
    required String Function() languageCode,
    HttpClientAdapter? adapter,
    bool enableLogging = kDebugMode,
    void Function(String line)? logSink,
  }) : dio = _newDio(config, adapter) {
    dio.interceptors.addAll([
      RequestIdInterceptor(),
      LanguageInterceptor(languageCode),
      if (enableLogging) SafeLogInterceptor(sink: logSink),
    ]);
  }

  static Dio _newDio(AppConfig config, HttpClientAdapter? adapter) {
    final dio = Dio(
      BaseOptions(
        baseUrl: config.apiUrl,
        connectTimeout: const Duration(seconds: 10),
        sendTimeout: const Duration(seconds: 20),
        receiveTimeout: const Duration(seconds: 20),
        headers: const {'Accept': 'application/json'},
        // Non-2xx responses are mapped by [mapDioException].
      ),
    );
    if (adapter != null) dio.httpClientAdapter = adapter;
    return dio;
  }

  /// Underlying Dio (uploads, downloads, advanced options).
  final Dio dio;

  /// `GET`.
  Future<Object?> get(
    String path, {
    Map<String, Object?>? query,
    bool authenticated = true,
    CancelToken? cancelToken,
  }) => _send(
    'GET',
    path,
    query: query,
    authenticated: authenticated,
    cancelToken: cancelToken,
  );

  /// `POST`.
  Future<Object?> post(
    String path, {
    Object? data,
    Map<String, Object?>? query,
    bool authenticated = true,
    CancelToken? cancelToken,
  }) => _send(
    'POST',
    path,
    data: data,
    query: query,
    authenticated: authenticated,
    cancelToken: cancelToken,
  );

  /// `PUT`.
  Future<Object?> put(
    String path, {
    Object? data,
    bool authenticated = true,
    CancelToken? cancelToken,
  }) => _send(
    'PUT',
    path,
    data: data,
    authenticated: authenticated,
    cancelToken: cancelToken,
  );

  /// `PATCH`.
  Future<Object?> patch(
    String path, {
    Object? data,
    bool authenticated = true,
    CancelToken? cancelToken,
  }) => _send(
    'PATCH',
    path,
    data: data,
    authenticated: authenticated,
    cancelToken: cancelToken,
  );

  /// `DELETE`.
  Future<Object?> delete(
    String path, {
    Object? data,
    bool authenticated = true,
    CancelToken? cancelToken,
  }) => _send(
    'DELETE',
    path,
    data: data,
    authenticated: authenticated,
    cancelToken: cancelToken,
  );

  Future<Object?> _send(
    String method,
    String path, {
    Object? data,
    Map<String, Object?>? query,
    bool authenticated = true,
    CancelToken? cancelToken,
  }) async {
    try {
      final response = await dio.request<Object?>(
        path,
        data: data,
        queryParameters: query == null
            ? null
            : {
                for (final entry in query.entries)
                  if (entry.value != null) entry.key: entry.value,
              },
        cancelToken: cancelToken,
        options: Options(
          method: method,
          extra: {ApiExtras.authenticated: authenticated},
          validateStatus: (status) => status != null && status < 400,
        ),
      );
      return response.data;
    } on DioException catch (error) {
      throw mapDioException(error);
    }
  }
}

/// Casts a decoded body to a JSON object or throws a descriptive
/// [UnknownFailure] (instead of a `TypeError`).
Json asJsonObject(Object? body) {
  if (body is Map) return Map<String, dynamic>.from(body);
  throw UnknownFailure(message: 'Expected a JSON object', cause: body);
}

/// Casts a decoded body to a list of JSON objects.
List<Json> asJsonList(Object? body) {
  if (body is List) return body.map(asJsonObject).toList(growable: false);
  throw UnknownFailure(message: 'Expected a JSON array', cause: body);
}

/// Runs [parse] and converts any decoding error into an [UnknownFailure], so
/// a malformed response can never crash a screen with a `TypeError`.
T parseJson<T>(Object? body, T Function(Json json) parse) {
  try {
    return parse(asJsonObject(body));
  } on AppFailure {
    rethrow;
  } on Object catch (error) {
    throw UnknownFailure(message: 'Malformed response', cause: error);
  }
}
