import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode, type ApiErrorBody } from '@nova/shared-contracts';

export type ApiErrorDetails = NonNullable<ApiErrorBody['details']>;

/**
 * The exception every module throws for expected failures. The global `AllExceptionsFilter` turns it
 * into the contract's error envelope `{ statusCode, code, message, details?, requestId, timestamp, path }`.
 *
 * ```ts
 * throw ApiException.notFound('Video not found');
 * throw new ApiException(409, ErrorCode.EMAIL_TAKEN, 'Email already registered');
 * ```
 */
export class ApiException extends HttpException {
  readonly code: ErrorCode | string;
  readonly details?: ApiErrorDetails;
  /** Extra response headers (e.g. `Retry-After`). */
  readonly headers?: Record<string, string>;

  constructor(
    statusCode: number,
    code: ErrorCode | string,
    message: string,
    details?: ApiErrorDetails,
    headers?: Record<string, string>,
  ) {
    super({ statusCode, code, message, details }, statusCode);
    this.code = code;
    this.details = details;
    this.headers = headers;
  }

  static badRequest(
    message: string,
    code: ErrorCode | string = ErrorCode.VALIDATION_FAILED,
    details?: ApiErrorDetails,
  ) {
    return new ApiException(HttpStatus.BAD_REQUEST, code, message, details);
  }

  static validation(
    details: Array<{ field?: string; message: string }>,
    message = 'Validation failed',
  ) {
    return new ApiException(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_FAILED, message, details);
  }

  static unauthorized(
    message = 'Authentication required',
    code: ErrorCode | string = ErrorCode.UNAUTHORIZED,
    details?: ApiErrorDetails,
  ) {
    return new ApiException(HttpStatus.UNAUTHORIZED, code, message, details);
  }

  static forbidden(
    message = 'You do not have access to this resource',
    code: ErrorCode | string = ErrorCode.FORBIDDEN,
    details?: ApiErrorDetails,
  ) {
    return new ApiException(HttpStatus.FORBIDDEN, code, message, details);
  }

  static notFound(message = 'Resource not found', code: ErrorCode | string = ErrorCode.NOT_FOUND) {
    return new ApiException(HttpStatus.NOT_FOUND, code, message);
  }

  static conflict(
    message: string,
    code: ErrorCode | string = ErrorCode.CONFLICT,
    details?: ApiErrorDetails,
  ) {
    return new ApiException(HttpStatus.CONFLICT, code, message, details);
  }

  static tooManyRequests(
    retryAfterSeconds: number,
    message = 'Too many requests, please try again later',
  ) {
    const seconds = Math.max(1, Math.ceil(retryAfterSeconds));
    return new ApiException(
      HttpStatus.TOO_MANY_REQUESTS,
      ErrorCode.RATE_LIMITED,
      message,
      undefined,
      {
        'Retry-After': String(seconds),
      },
    );
  }

  static featureDisabled(feature: string) {
    return new ApiException(
      HttpStatus.NOT_FOUND,
      ErrorCode.FEATURE_DISABLED,
      `Feature "${feature}" is disabled`,
    );
  }

  /** A dependency the operation cannot safely run without is down (clients should retry later). */
  static serviceUnavailable(
    message = 'Service temporarily unavailable, please try again shortly',
    retryAfterSeconds = 30,
  ) {
    return new ApiException(
      HttpStatus.SERVICE_UNAVAILABLE,
      ErrorCode.SERVICE_UNAVAILABLE,
      message,
      undefined,
      { 'Retry-After': String(Math.max(1, Math.ceil(retryAfterSeconds))) },
    );
  }
}
