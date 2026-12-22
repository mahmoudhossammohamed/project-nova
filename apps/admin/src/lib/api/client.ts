import type { z } from 'zod';
import type { SessionData } from '../auth/session';
import { ApiError, SessionExpiredError, SessionRefreshRequiredError } from './errors';
import { buildQueryString, type Query } from './query';
import { refreshSession } from './refresh';

/** Where the session lives (httpOnly cookie in production code, a memory stub in tests). */
export interface SessionStore {
  get(): Promise<SessionData | null>;
  save(session: SessionData): Promise<void>;
  clear(): Promise<void>;
  /** Whether rotated tokens can be written back in the current context (false while rendering a page). */
  canPersist(): Promise<boolean>;
}

export interface ApiClientConfig {
  baseUrl: string;
  store: SessionStore;
  fetchImpl?: typeof fetch;
  language?: string;
  requestId?: string;
  timeoutMs?: number;
  /** Refresh early when the access token expires within this many seconds. */
  refreshSkewSeconds?: number;
  now?: () => number;
  refresh?: typeof refreshSession;
}

export interface RequestOptions<T> {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  query?: Query;
  body?: unknown;
  schema?: z.ZodType<T>;
}

/**
 * `401 MFA_REQUIRED` / `MFA_INVALID` answer a second-factor challenge on a valid session (e.g. wrong
 * code while turning MFA off); they must not be mistaken for an expired access token.
 */
async function isMfaChallenge(res: Response): Promise<boolean> {
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as { code?: unknown } | null;
  return typeof body?.code === 'string' && body.code.startsWith('MFA_');
}

export class ApiClient {
  constructor(private readonly cfg: ApiClientConfig) {}

  async request<T = void>(opts: RequestOptions<T>): Promise<T> {
    const now = this.cfg.now ?? Date.now;
    let session = await this.cfg.store.get();
    if (!session) throw new SessionExpiredError();

    const skew = (this.cfg.refreshSkewSeconds ?? 20) * 1000;
    if (session.accessExpiresAt - now() <= skew) session = await this.refresh(session);

    let res = await this.send(session, opts);
    if (res.status === 401 && !(await isMfaChallenge(res))) {
      // Token revoked or expired between our check and the API: rotate once and retry.
      session = await this.refresh(session);
      res = await this.send(session, opts);
      if (res.status === 401 && !(await isMfaChallenge(res))) {
        await this.cfg.store.clear().catch(() => undefined);
        throw new SessionExpiredError();
      }
    }
    return this.parse(res, opts);
  }

  private async refresh(current: SessionData): Promise<SessionData> {
    if (!(await this.cfg.store.canPersist())) throw new SessionRefreshRequiredError();
    // Another request may already have rotated the cookie.
    const latest = (await this.cfg.store.get()) ?? current;
    const refreshFn = this.cfg.refresh ?? refreshSession;
    const next = await refreshFn(latest, {
      baseUrl: this.cfg.baseUrl,
      fetchImpl: this.cfg.fetchImpl,
      now: this.cfg.now,
      requestId: this.cfg.requestId,
    });
    if (!next) {
      await this.cfg.store.clear().catch(() => undefined);
      throw new SessionExpiredError();
    }
    await this.cfg.store.save(next);
    return next;
  }

  private async send<T>(session: SessionData, opts: RequestOptions<T>): Promise<Response> {
    const doFetch = this.cfg.fetchImpl ?? fetch;
    const headers: Record<string, string> = {
      accept: 'application/json',
      authorization: `Bearer ${session.accessToken}`,
    };
    if (this.cfg.language) headers['accept-language'] = this.cfg.language;
    if (this.cfg.requestId) headers['x-request-id'] = this.cfg.requestId;
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    try {
      return await doFetch(
        `${this.cfg.baseUrl}/api/v1${opts.path}${buildQueryString(opts.query)}`,
        {
          method: opts.method ?? 'GET',
          headers,
          body,
          cache: 'no-store',
          signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 15_000),
        },
      );
    } catch {
      throw new ApiError(503, 'API_UNAVAILABLE', 'The API is unreachable');
    }
  }

  private async parse<T>(res: Response, opts: RequestOptions<T>): Promise<T> {
    if (!res.ok) throw await ApiError.fromResponse(res);
    if (res.status === 204 || !opts.schema) return undefined as T;

    const json: unknown = await res.json().catch(() => undefined);
    const parsed = opts.schema.safeParse(json);
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 5).map((i) => ({
        field: i.path.join('.'),
        message: i.message,
      }));
      console.error('[admin] unexpected API response shape', opts.path, JSON.stringify(issues));
      throw new ApiError(
        502,
        'INVALID_RESPONSE',
        'The API returned a response the dashboard does not understand',
        issues,
        res.headers.get('x-request-id') ?? this.cfg.requestId,
      );
    }
    return parsed.data;
  }
}
