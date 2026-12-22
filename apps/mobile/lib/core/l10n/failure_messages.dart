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
    // Lock-outs (e.g. too many wrong second-factor codes) keep their code but
    // the useful part for the user is the wait time.
    if (this case RateLimitedFailure(:final retryAfter)) {
      return retryAfter == null
          ? l10n.failureRateLimited
          : l10n.failureRateLimitedIn(
              retryAfter.inSeconds < 1 ? 1 : retryAfter.inSeconds,
            );
    }
    final byCode = switch (code) {
      ApiErrorCode.invalidCredentials when this is ForbiddenFailure =>
        l10n.failureWrongPassword,
      ApiErrorCode.invalidCredentials => l10n.failureInvalidCredentials,
      ApiErrorCode.tokenInvalid ||
      ApiErrorCode.tokenExpired => l10n.failureTokenInvalid,
      ApiErrorCode.emailTaken => l10n.failureEmailTaken,
      ApiErrorCode.usernameTaken => l10n.failureUsernameTaken,
      ApiErrorCode.weakPassword => l10n.failureWeakPassword,
      ApiErrorCode.accountSuspended => l10n.failureAccountSuspended,
      ApiErrorCode.accountBanned => l10n.failureAccountBanned,
      ApiErrorCode.emailNotVerified => l10n.failureEmailNotVerified,
      ApiErrorCode.accountPendingVerification =>
        l10n.failureAccountPendingVerification,
      ApiErrorCode.accountRestricted => switch (this) {
        ForbiddenFailure(:final restrictionReason?) =>
          l10n.failureAccountRestrictedReason(restrictionReason),
        _ => l10n.failureAccountRestricted,
      },
      ApiErrorCode.mfaRequired => l10n.failureMfaRequired,
      ApiErrorCode.mfaInvalid => l10n.failureMfaInvalid,
      ApiErrorCode.mfaEnrollmentRequired => l10n.failureMfaEnrollmentRequired,
      ApiErrorCode.mfaAlreadyEnabled => l10n.failureMfaAlreadyEnabled,
      ApiErrorCode.mfaNotEnabled => l10n.failureMfaNotEnabled,
      ApiErrorCode.otpInvalid => l10n.failureOtpInvalid,
      ApiErrorCode.otpExpired => l10n.failureOtpExpired,
      ApiErrorCode.phoneAlreadyVerified => l10n.failurePhoneAlreadyVerified,
      ApiErrorCode.oauthTokenInvalid => l10n.failureOauthTokenInvalid,
      ApiErrorCode.oauthAccountExists => l10n.failureOauthAccountExists,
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
      RateLimitedFailure() => l10n.failureRateLimited,
      ServerFailure() => l10n.failureServer,
      UnknownFailure() => l10n.failureUnknown,
    };
  }
}
