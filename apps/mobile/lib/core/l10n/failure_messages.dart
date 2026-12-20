import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';

/// User-facing, localised copy for an [AppFailure].
extension AppFailureL10n on AppFailure {
  /// A message safe to show to the user in the active language.
  ///
  /// Known failure types and error codes map to client-side translations. The
  /// server's own `message` is only shown for forbidden/conflict failures with
  /// an unrecognised code, where it carries a specific business rule.
  String localizedMessage(AppLocalizations l10n) {
    final byCode = switch (code) {
      ApiErrorCode.invalidCredentials => l10n.failureInvalidCredentials,
      ApiErrorCode.tokenInvalid ||
      ApiErrorCode.tokenExpired => l10n.failureTokenInvalid,
      ApiErrorCode.emailTaken => l10n.failureEmailTaken,
      ApiErrorCode.usernameTaken => l10n.failureUsernameTaken,
      ApiErrorCode.weakPassword => l10n.failureWeakPassword,
      ApiErrorCode.accountSuspended => l10n.failureAccountSuspended,
      ApiErrorCode.accountBanned => l10n.failureAccountBanned,
      ApiErrorCode.emailNotVerified => l10n.failureEmailNotVerified,
      _ => null,
    };
    if (byCode != null) return byCode;

    return switch (this) {
      OfflineFailure() => l10n.failureOffline,
      TimeoutFailure() => l10n.failureTimeout,
      ValidationFailure() => l10n.failureValidation,
      UnauthorizedFailure(sessionExpired: true) => l10n.failureSessionExpired,
      UnauthorizedFailure() => l10n.failureUnauthorized,
      ForbiddenFailure(:final message) => message ?? l10n.failureForbidden,
      NotFoundFailure() => l10n.failureNotFound,
      ConflictFailure(:final message) => message ?? l10n.failureConflict,
      RateLimitedFailure(:final retryAfter) =>
        retryAfter == null
            ? l10n.failureRateLimited
            : l10n.failureRateLimitedIn(
                retryAfter.inSeconds < 1 ? 1 : retryAfter.inSeconds,
              ),
      ServerFailure() => l10n.failureServer,
      UnknownFailure() => l10n.failureUnknown,
    };
  }
}
