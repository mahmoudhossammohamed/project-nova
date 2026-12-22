/// Machine-readable error codes returned in `ApiError.code`.
///
/// Mirrors `ErrorCode` in `packages/shared-contracts/src/error-codes.ts`
/// (only the codes the client reacts to).
abstract final class ApiErrorCode {
  static const validationFailed = 'VALIDATION_FAILED';
  static const unauthorized = 'UNAUTHORIZED';
  static const forbidden = 'FORBIDDEN';
  static const notFound = 'NOT_FOUND';
  static const conflict = 'CONFLICT';
  static const rateLimited = 'RATE_LIMITED';
  static const internalError = 'INTERNAL_ERROR';
  static const featureDisabled = 'FEATURE_DISABLED';
  static const payloadTooLarge = 'PAYLOAD_TOO_LARGE';
  static const invalidCredentials = 'INVALID_CREDENTIALS';
  static const tokenExpired = 'TOKEN_EXPIRED';
  static const tokenInvalid = 'TOKEN_INVALID';
  static const refreshTokenReused = 'REFRESH_TOKEN_REUSED';
  static const emailTaken = 'EMAIL_TAKEN';
  static const usernameTaken = 'USERNAME_TAKEN';
  static const emailNotVerified = 'EMAIL_NOT_VERIFIED';
  static const accountSuspended = 'ACCOUNT_SUSPENDED';
  static const accountBanned = 'ACCOUNT_BANNED';
  static const accountPendingDeletion = 'ACCOUNT_PENDING_DELETION';
  static const accountPendingVerification = 'ACCOUNT_PENDING_VERIFICATION';
  static const accountRestricted = 'ACCOUNT_RESTRICTED';
  static const mfaRequired = 'MFA_REQUIRED';
  static const mfaInvalid = 'MFA_INVALID';
  static const mfaEnrollmentRequired = 'MFA_ENROLLMENT_REQUIRED';
  static const mfaAlreadyEnabled = 'MFA_ALREADY_ENABLED';
  static const mfaNotEnabled = 'MFA_NOT_ENABLED';
  static const otpInvalid = 'OTP_INVALID';
  static const otpExpired = 'OTP_EXPIRED';
  static const phoneAlreadyVerified = 'PHONE_ALREADY_VERIFIED';
  static const oauthTokenInvalid = 'OAUTH_TOKEN_INVALID';
  static const oauthAccountExists = 'OAUTH_ACCOUNT_EXISTS';
  static const weakPassword = 'WEAK_PASSWORD';
  static const privateAccount = 'PRIVATE_ACCOUNT';
  static const userBlocked = 'USER_BLOCKED';
  static const contentRemoved = 'CONTENT_REMOVED';
}
