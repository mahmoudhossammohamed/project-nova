import 'dart:io';

import 'package:dio/dio.dart';
import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/errors/app_failure.dart';

/// Parsed API error envelope (`docs/api/API_CONTRACT.md` §1):
/// `{ statusCode, code, message, details?, requestId, timestamp, path }`.
class ApiErrorEnvelope {
  const ApiErrorEnvelope({
    this.statusCode,
    this.code,
    this.message,
    this.fieldErrors = const {},
    this.requestId,
    this.details,
  });

  /// Lenient parser: returns `null` when [data] is not an error envelope.
  static ApiErrorEnvelope? tryParse(Object? data) {
    if (data is! Map) return null;
    final json = Map<String, Object?>.from(data);
    final rawMessage = json['message'];
    final fieldErrors = <String, List<String>>{};
    final details = json['details'];

    if (details is List) {
      for (final entry in details) {
        if (entry is Map) {
          final field = entry['field'];
          final message = entry['message'];
          if (message is String) {
            fieldErrors
                .putIfAbsent(field is String ? field : '_', () => [])
                .add(message);
          }
        }
      }
    }

    String? message;
    if (rawMessage is String) {
      message = rawMessage;
    } else if (rawMessage is List) {
      // class-validator style `message: string[]`.
      message = rawMessage.whereType<String>().join('\n');
    }

    final status = json['statusCode'];
    final code = json['code'];
    final requestId = json['requestId'];
    return ApiErrorEnvelope(
      statusCode: status is int ? status : null,
      code: code is String ? code : null,
      message: message,
      fieldErrors: fieldErrors,
      requestId: requestId is String ? requestId : null,
      details: details is Map ? Map<String, Object?>.from(details) : null,
    );
  }

  final int? statusCode;
  final String? code;
  final String? message;

  /// `details` entries shaped `{ field, message }`; entries without a field
  /// are stored under `_`.
  final Map<String, List<String>> fieldErrors;
  final String? requestId;

  /// Non-list `details` payload (e.g. `{ retryAfter: 30 }`).
  final Map<String, Object?>? details;

  /// `details.reason` (e.g. why an account was restricted), if it is text.
  String? get reason {
    final value = details?['reason'];
    return value is String && value.trim().isNotEmpty ? value.trim() : null;
  }
}

/// Converts anything Dio can throw into a typed [AppFailure].
AppFailure mapDioException(DioException exception) {
  final error = exception.error;
  if (error is AppFailure) return error;

  switch (exception.type) {
    case DioExceptionType.connectionTimeout:
    case DioExceptionType.sendTimeout:
    case DioExceptionType.receiveTimeout:
    case DioExceptionType.transformTimeout:
      return const TimeoutFailure();
    case DioExceptionType.connectionError:
      return const OfflineFailure();
    case DioExceptionType.badResponse:
      final response = exception.response;
      if (response != null) return mapErrorResponse(response);
      return UnknownFailure(cause: exception);
    case DioExceptionType.cancel:
      return UnknownFailure(message: 'cancelled', cause: exception);
    case DioExceptionType.badCertificate:
      return UnknownFailure(message: 'bad certificate', cause: exception);
    case DioExceptionType.unknown:
      if (error is SocketException || error is HttpException) {
        return const OfflineFailure();
      }
      return UnknownFailure(cause: exception);
  }
}

/// Maps a non-2xx [Response] to an [AppFailure] using status + envelope code.
AppFailure mapErrorResponse(Response<Object?> response) {
  final status = response.statusCode ?? 0;
  final envelope = ApiErrorEnvelope.tryParse(response.data);
  final code = envelope?.code;
  final message = envelope?.message;
  final requestId = envelope?.requestId;

  switch (status) {
    case 400:
    case 422:
      var fieldErrors = envelope?.fieldErrors ?? const {};
      if (fieldErrors.isEmpty && code == ApiErrorCode.weakPassword) {
        fieldErrors = {
          'password': [?message],
        };
      }
      return ValidationFailure(
        fieldErrors: fieldErrors,
        message: message,
        code: code,
        requestId: requestId,
      );
    case 401:
      return UnauthorizedFailure(
        message: message,
        code: code,
        requestId: requestId,
      );
    case 403:
      return ForbiddenFailure(
        restrictionReason: code == ApiErrorCode.accountRestricted
            ? envelope?.reason
            : null,
        message: message,
        code: code,
        requestId: requestId,
      );
    case 404:
      return NotFoundFailure(
        message: message,
        code: code,
        requestId: requestId,
      );
    case 409:
      return ConflictFailure(
        message: message,
        code: code,
        requestId: requestId,
      );
    case 429:
      return RateLimitedFailure(
        retryAfter:
            _parseRetryAfter(response.headers.value('retry-after')) ??
            _retryAfterFromDetails(envelope?.details),
        message: message,
        code: code,
        requestId: requestId,
      );
  }
  if (status >= 500) {
    return ServerFailure(
      statusCode: status,
      message: message,
      code: code,
      requestId: requestId,
    );
  }
  return UnknownFailure(
    statusCode: status,
    message: message,
    code: code,
    requestId: requestId,
  );
}

Duration? _retryAfterFromDetails(Map<String, Object?>? details) {
  final value = details?['retryAfter'];
  return value is num ? Duration(seconds: value.ceil()) : null;
}

/// `Retry-After` is either delta-seconds or an HTTP date.
Duration? _parseRetryAfter(String? header, {DateTime? now}) {
  if (header == null || header.trim().isEmpty) return null;
  final seconds = int.tryParse(header.trim());
  if (seconds != null) return Duration(seconds: seconds < 0 ? 0 : seconds);
  try {
    final date = HttpDate.parse(header.trim());
    final delta = date.difference((now ?? DateTime.now()).toUtc());
    return delta.isNegative ? Duration.zero : delta;
  } on Object {
    return null;
  }
}
