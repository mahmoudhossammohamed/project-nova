export type ApiErrorDetails = Array<{ field?: string; message: string }> | Record<string, unknown>;

/** Unified error for every failed API interaction (HTTP error envelope, network failure, bad payload). */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: ApiErrorDetails,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }
  get isForbidden(): boolean {
    return this.status === 403;
  }
  get isNotFound(): boolean {
    return this.status === 404;
  }

  /** `{ field: message }` extracted from validation envelopes (`details: [{ field, message }]`). */
  get fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    if (Array.isArray(this.details)) {
      for (const d of this.details) {
        if (
          d &&
          typeof d.message === 'string' &&
          typeof d.field === 'string' &&
          !(d.field in out)
        ) {
          out[d.field] = d.message;
        }
      }
    }
    return out;
  }

  static async fromResponse(res: Response): Promise<ApiError> {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      body = undefined;
    }
    const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
    const message = Array.isArray(b.message)
      ? b.message.filter((m) => typeof m === 'string').join('; ')
      : typeof b.message === 'string'
        ? b.message
        : undefined;
    const requestId =
      (typeof b.requestId === 'string' ? b.requestId : undefined) ??
      res.headers.get('x-request-id') ??
      undefined;
    return new ApiError(
      res.status,
      typeof b.code === 'string' ? b.code : defaultCode(res.status),
      message || res.statusText || 'Request failed',
      b.details as ApiErrorDetails | undefined,
      requestId,
    );
  }
}

export function defaultCode(status: number): string {
  switch (status) {
    case 400:
    case 422:
      return 'VALIDATION_FAILED';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 429:
      return 'RATE_LIMITED';
    default:
      return status >= 500 ? 'INTERNAL_ERROR' : 'UNKNOWN_ERROR';
  }
}

/** The session cannot be recovered (refresh rejected / revoked): the user must sign in again. */
export class SessionExpiredError extends Error {
  constructor() {
    super('Session expired');
    this.name = 'SessionExpiredError';
  }
}

/**
 * The access token needs refreshing but the current context (server component render) cannot persist
 * the rotated cookie. The caller redirects to `/session/refresh`, which can.
 */
export class SessionRefreshRequiredError extends Error {
  constructor() {
    super('Session refresh required');
    this.name = 'SessionRefreshRequiredError';
  }
}

/** Plain-object error safe to pass from server to client components. */
export interface ApiErrorView {
  status: number;
  code: string;
  message: string;
  requestId?: string;
  fieldErrors?: Record<string, string>;
}

export function toErrorView(error: ApiError): ApiErrorView {
  const fieldErrors = error.fieldErrors;
  return {
    status: error.status,
    code: error.code,
    message: error.message,
    requestId: error.requestId,
    ...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
  };
}
