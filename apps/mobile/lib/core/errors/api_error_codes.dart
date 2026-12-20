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
  static const weakPassword = 'WEAK_PASSWORD';
  static const privateAccount = 'PRIVATE_ACCOUNT';
  static const userBlocked = 'USER_BLOCKED';
  static const contentRemoved = 'CONTENT_REMOVED';
}
