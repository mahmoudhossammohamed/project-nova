import 'package:nova_app/core/errors/api_error_codes.dart';

/// Typed failure every data layer throws instead of raw `DioException`s.
///
/// Use an exhaustive `switch` in presentation code:
///
/// ```dart
/// switch (failure) {
///   case OfflineFailure(): ...
///   case ValidationFailure(:final fieldErrors): ...
/// }
/// ```
///
/// User-facing, localised copy comes from `AppFailureL10n.localizedMessage`
/// (`core/l10n/failure_messages.dart`); [message] is the server's text and is
/// only used as a fallback for unknown codes.
sealed class AppFailure implements Exception {
  const AppFailure({this.message, this.code, this.requestId});

  /// Message returned by the API (already localised by `Accept-Language`).
  final String? message;

  /// Machine-readable code (`ApiErrorCode`), when the API sent one.
  final String? code;

  /// Correlation id echoed by the API; quote it in bug reports.
  final String? requestId;

  @override
  String toString() => '$runtimeType(code: $code, message: $message)';
}

/// No connectivity (DNS/socket failure, airplane mode, server unreachable).
final class OfflineFailure extends AppFailure {
  const OfflineFailure({super.message});
}

/// The request did not complete in time.
final class TimeoutFailure extends AppFailure {
  const TimeoutFailure({super.message});
}

/// `400`/`422`: input rejected; [fieldErrors] maps the API field → messages.
final class ValidationFailure extends AppFailure {
  const ValidationFailure({
    this.fieldErrors = const {},
    super.message,
    super.code,
    super.requestId,
  });

  /// Per-field messages (`details: [{field, message}]`).
  final Map<String, List<String>> fieldErrors;

  /// First message for [field], if any.
  String? errorFor(String field) {
    final messages = fieldErrors[field];
    return messages == null || messages.isEmpty ? null : messages.first;
  }
}

/// `401`: bad credentials or an invalid/expired session.
final class UnauthorizedFailure extends AppFailure {
  const UnauthorizedFailure({
    this.sessionExpired = false,
    super.message,
    super.code,
    super.requestId,
  });

  /// True when the stored session could not be refreshed and was wiped.
  final bool sessionExpired;

  /// True for a wrong identifier/password on login.
  bool get isInvalidCredentials => code == ApiErrorCode.invalidCredentials;

  /// The password was right but the account needs a second factor.
  bool get isMfaRequired => code == ApiErrorCode.mfaRequired;

  /// The authenticator/recovery code was wrong, expired or already used.
  bool get isMfaInvalid => code == ApiErrorCode.mfaInvalid;
}

/// `403`: authenticated but not allowed (incl. restricted accounts).
final class ForbiddenFailure extends AppFailure {
  const ForbiddenFailure({
    this.restrictionReason,
    super.message,
    super.code,
    super.requestId,
  });

  /// Why staff restricted the account (`details.reason` of
  /// `ACCOUNT_RESTRICTED`), when the API sent one.
  final String? restrictionReason;

  /// The account is read-only until the e-mail address is confirmed.
  bool get isPendingVerification =>
      code == ApiErrorCode.accountPendingVerification;

  /// The account is in staff-imposed read-only mode.
  bool get isReadOnlyRestricted => code == ApiErrorCode.accountRestricted;

  /// A write was rejected because of the account state (read-only modes);
  /// the user stays signed in.
  bool get isAccountStateBlock => isPendingVerification || isReadOnlyRestricted;

  /// The account is temporarily suspended.
  bool get isSuspended => code == ApiErrorCode.accountSuspended;

  /// The account is permanently banned.
  bool get isBanned => code == ApiErrorCode.accountBanned;

  /// Suspended or banned: only account/status routes remain available.
  bool get isAccountRestricted => isSuspended || isBanned;

  /// The email address must be verified first.
  bool get isEmailNotVerified => code == ApiErrorCode.emailNotVerified;
}

/// `404`.
final class NotFoundFailure extends AppFailure {
  const NotFoundFailure({super.message, super.code, super.requestId});
}

/// `409`: e.g. `EMAIL_TAKEN`, `USERNAME_TAKEN`.
final class ConflictFailure extends AppFailure {
  const ConflictFailure({super.message, super.code, super.requestId});
}

/// `429`: slow down; [retryAfter] comes from the `Retry-After` header.
final class RateLimitedFailure extends AppFailure {
  const RateLimitedFailure({
    this.retryAfter,
    super.message,
    super.code,
    super.requestId,
  });

  final Duration? retryAfter;
}

/// `5xx`.
final class ServerFailure extends AppFailure {
  const ServerFailure({
    this.statusCode,
    super.message,
    super.code,
    super.requestId,
  });

  final int? statusCode;
}

/// Anything else (malformed responses, unmapped 4xx, cancelled requests).
final class UnknownFailure extends AppFailure {
  const UnknownFailure({
    this.statusCode,
    this.cause,
    super.message,
    super.code,
    super.requestId,
  });

  final int? statusCode;
  final Object? cause;
}

/// Failures that only a retry (later) can fix.
extension AppFailureTraits on AppFailure {
  /// Offline, timeout or 5xx: the user can simply try again.
  bool get isTransient =>
      this is OfflineFailure ||
      this is TimeoutFailure ||
      this is ServerFailure ||
      this is RateLimitedFailure;
}
