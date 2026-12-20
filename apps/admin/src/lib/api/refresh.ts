import { isStaffRole } from '@nova/shared-contracts';
import type { SessionData } from '../auth/session';
import { ApiError } from './errors';
import { authTokensSchema, meViewSchema } from './schemas';

/** A rotated refresh result stays reusable briefly: requests that left the browser before the new cookie arrived still carry the old token. */
const GRACE_MS = 60_000;
const REFRESH_TIMEOUT_MS = 10_000;

interface RefreshState {
  inflight: Map<string, Promise<SessionData | null>>;
  recent: Map<string, { session: SessionData; expires: number }>;
}

/** Shared per process via globalThis (best effort: the proxy and the render pipeline may be separate module graphs). */
function state(): RefreshState {
  const g = globalThis as typeof globalThis & { __novaAdminRefresh?: RefreshState };
  g.__novaAdminRefresh ??= { inflight: new Map(), recent: new Map() };
  return g.__novaAdminRefresh;
}

export interface RefreshOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  requestId?: string;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Rotates the refresh token. Single-flight per refresh token so parallel requests never present the
 * same (single-use) token twice. Resolves `null` when the session can no longer be used (token rejected
 * or the account lost staff access) and throws `ApiError` for transient failures (API down, 5xx, 429).
 */
export async function refreshSession(
  session: SessionData,
  opts: RefreshOptions,
): Promise<SessionData | null> {
  const key = await sha256Hex(session.refreshToken);
  const s = state();
  const now = (opts.now ?? Date.now)();

  for (const [k, v] of s.recent) if (v.expires <= now) s.recent.delete(k);
  const reuse = s.recent.get(key);
  if (reuse) return reuse.session;

  const running = s.inflight.get(key);
  if (running) return running;

  const promise = performRefresh(session, opts)
    .then((next) => {
      if (next) s.recent.set(key, { session: next, expires: (opts.now ?? Date.now)() + GRACE_MS });
      return next;
    })
    .finally(() => s.inflight.delete(key));
  s.inflight.set(key, promise);
  return promise;
}

export function resetRefreshState(): void {
  const s = state();
  s.inflight.clear();
  s.recent.clear();
}

async function post(
  opts: RefreshOptions,
  path: string,
  body: unknown,
  accessToken?: string,
): Promise<Response> {
  const doFetch = opts.fetchImpl ?? fetch;
  try {
    return await doFetch(`${opts.baseUrl}/api/v1${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        ...(opts.requestId ? { 'x-request-id': opts.requestId } : {}),
      },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    });
  } catch {
    throw new ApiError(503, 'API_UNAVAILABLE', 'The API is unreachable');
  }
}

async function performRefresh(
  session: SessionData,
  opts: RefreshOptions,
): Promise<SessionData | null> {
  const now = (opts.now ?? Date.now)();
  const res = await post(opts, '/auth/refresh', { refreshToken: session.refreshToken });
  if (res.status >= 400 && res.status < 500 && res.status !== 429) return null;
  if (!res.ok) throw await ApiError.fromResponse(res);

  const parsed = authTokensSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new ApiError(502, 'INVALID_RESPONSE', 'Unexpected refresh response');
  const tokens = parsed.data;

  let next: SessionData = {
    ...session,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    accessExpiresAt: now + tokens.expiresIn * 1000,
  };

  // Re-check identity so a demoted / restricted account loses dashboard access within one token lifetime.
  const doFetch = opts.fetchImpl ?? fetch;
  try {
    const me = await doFetch(`${opts.baseUrl}/api/v1/me`, {
      headers: { authorization: `Bearer ${tokens.accessToken}`, accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    });
    if (me.status === 401 || me.status === 403) return null;
    if (me.ok) {
      const user = meViewSchema.safeParse(await me.json().catch(() => null));
      if (user.success) {
        if (!isStaffRole(user.data.role) || user.data.status !== 'ACTIVE') {
          await post(
            opts,
            '/auth/logout',
            { refreshToken: tokens.refreshToken },
            tokens.accessToken,
          ).catch(() => undefined);
          return null;
        }
        next = {
          ...next,
          user: {
            ...next.user,
            role: user.data.role,
            username: user.data.username,
            email: user.data.email,
            displayName: user.data.profile.displayName,
          },
        };
      }
    }
  } catch {
    // Identity re-check is best effort; the API itself still enforces permissions on every call.
  }
  return next;
}
