// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { SessionData } from '@/lib/auth/session';
import { authApiResponse, jsonResponse, makeSession, NOW } from '@/test/factories';
import { ApiClient, type SessionStore } from './client';
import { ApiError, SessionExpiredError, SessionRefreshRequiredError } from './errors';
import { refreshSession, resetRefreshState } from './refresh';

function memoryStore(initial: SessionData | null, canPersist = true) {
  let current = initial;
  const store: SessionStore & { current: () => SessionData | null } = {
    get: async () => current,
    save: async (s) => {
      current = s;
    },
    clear: async () => {
      current = null;
    },
    canPersist: async () => canPersist,
    current: () => current,
  };
  return store;
}

const okSchema = z.object({ ok: z.boolean() });
const header = (init: unknown, name: string) =>
  (init as { headers: Record<string, string> }).headers[name];

beforeEach(() => resetRefreshState());

describe('ApiClient', () => {
  it('attaches bearer token, language and request id, and builds the versioned URL', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }));
    const client = new ApiClient({
      baseUrl: 'http://api.test',
      store: memoryStore(makeSession()),
      fetchImpl,
      language: 'ar',
      requestId: 'req-1',
      now: () => NOW,
    });
    await client.request({
      path: '/admin/users',
      query: { page: 2, q: 'a b', skip: undefined },
      schema: okSchema,
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://api.test/api/v1/admin/users?page=2&q=a+b');
    expect(header(init, 'authorization')).toBe('Bearer access-1');
    expect(header(init, 'accept-language')).toBe('ar');
    expect(header(init, 'x-request-id')).toBe('req-1');
  });

  it('sends JSON bodies with a content type', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    const client = new ApiClient({
      baseUrl: 'http://api.test',
      store: memoryStore(makeSession()),
      fetchImpl,
      now: () => NOW,
    });
    await client.request({ method: 'POST', path: '/admin/users/u1/ban', body: { reason: 'spam' } });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(header(init, 'content-type')).toBe('application/json');
    expect(init.body).toBe('{"reason":"spam"}');
  });

  it('maps the error envelope to ApiError with code, status, details and request id', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        {
          statusCode: 422,
          code: 'VALIDATION_FAILED',
          message: 'Validation failed',
          details: [{ field: 'reason', message: 'is required' }],
          requestId: 'abc',
        },
        { status: 422 },
      ),
    );
    const client = new ApiClient({
      baseUrl: 'http://api.test',
      store: memoryStore(makeSession()),
      fetchImpl,
      now: () => NOW,
    });
    const error = await client.request({ path: '/x' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    const api = error as ApiError;
    expect(api).toMatchObject({ status: 422, code: 'VALIDATION_FAILED', requestId: 'abc' });
    expect(api.fieldErrors).toEqual({ reason: 'is required' });
  });

  it('falls back to a status-derived code when the body is not an envelope', async () => {
    const fetchImpl = vi.fn(async () => new Response('<html>bad gateway</html>', { status: 404 }));
    const client = new ApiClient({
      baseUrl: 'http://api.test',
      store: memoryStore(makeSession()),
      fetchImpl,
      now: () => NOW,
    });
    await expect(client.request({ path: '/x' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });

  it('wraps network failures as API_UNAVAILABLE', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const client = new ApiClient({
      baseUrl: 'http://api.test',
      store: memoryStore(makeSession()),
      fetchImpl,
      now: () => NOW,
    });
    await expect(client.request({ path: '/x' })).rejects.toMatchObject({
      status: 503,
      code: 'API_UNAVAILABLE',
    });
  });

  it('rejects responses that violate the expected schema', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetchImpl = vi.fn(async () => jsonResponse({ ok: 'yes' }));
    const client = new ApiClient({
      baseUrl: 'http://api.test',
      store: memoryStore(makeSession()),
      fetchImpl,
      now: () => NOW,
    });
    await expect(client.request({ path: '/x', schema: okSchema })).rejects.toMatchObject({
      status: 502,
      code: 'INVALID_RESPONSE',
    });
  });

  it('throws SessionExpiredError without a session', async () => {
    const client = new ApiClient({
      baseUrl: 'http://api.test',
      store: memoryStore(null),
      fetchImpl: vi.fn(),
    });
    await expect(client.request({ path: '/x' })).rejects.toBeInstanceOf(SessionExpiredError);
  });
});

describe('ApiClient token refresh', () => {
  function refreshingFetch(handlers: { dataStatuses?: number[]; refreshStatus?: number } = {}) {
    const dataStatuses = [...(handlers.dataStatuses ?? [])];
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? 'GET'} ${u.replace('http://api.test/api/v1', '')}`);
      if (u.endsWith('/auth/refresh')) {
        if (handlers.refreshStatus && handlers.refreshStatus !== 200) {
          return jsonResponse({ code: 'TOKEN_INVALID' }, { status: handlers.refreshStatus });
        }
        return jsonResponse(
          authApiResponse('MODERATOR', { accessToken: 'access-2', refreshToken: 'refresh-2' })
            .tokens,
        );
      }
      if (u.endsWith('/me')) return jsonResponse(authApiResponse('MODERATOR').user);
      const status = dataStatuses.shift() ?? 200;
      return status === 200
        ? jsonResponse({ ok: true })
        : jsonResponse({ code: 'UNAUTHORIZED' }, { status });
    });
    return { fetchImpl, calls };
  }

  it('refreshes proactively when the access token is about to expire and persists the rotation', async () => {
    const store = memoryStore(makeSession({ accessExpiresAt: NOW + 5_000 }));
    const { fetchImpl, calls } = refreshingFetch();
    const client = new ApiClient({ baseUrl: 'http://api.test', store, fetchImpl, now: () => NOW });
    await client.request({ path: '/admin/users', schema: okSchema });
    expect(calls[0]).toBe('POST /auth/refresh');
    const dataCall = fetchImpl.mock.calls.find((c) => String(c[0]).endsWith('/admin/users'));
    expect(header(dataCall?.[1], 'authorization')).toBe('Bearer access-2');
    expect(store.current()).toMatchObject({ accessToken: 'access-2', refreshToken: 'refresh-2' });
  });

  it('on 401 refreshes once and retries the request', async () => {
    const store = memoryStore(makeSession());
    const { fetchImpl, calls } = refreshingFetch({ dataStatuses: [401, 200] });
    const client = new ApiClient({ baseUrl: 'http://api.test', store, fetchImpl, now: () => NOW });
    await expect(client.request({ path: '/admin/users', schema: okSchema })).resolves.toEqual({
      ok: true,
    });
    expect(calls.filter((c) => c.includes('/admin/users'))).toHaveLength(2);
    expect(calls.filter((c) => c.includes('/auth/refresh'))).toHaveLength(1);
  });

  it('signs out (clears the session) when the refresh is rejected', async () => {
    const store = memoryStore(makeSession({ accessExpiresAt: NOW - 1 }));
    const { fetchImpl } = refreshingFetch({ refreshStatus: 401 });
    const client = new ApiClient({ baseUrl: 'http://api.test', store, fetchImpl, now: () => NOW });
    await expect(client.request({ path: '/admin/users' })).rejects.toBeInstanceOf(
      SessionExpiredError,
    );
    expect(store.current()).toBeNull();
  });

  it('signs out when the retried request is still unauthorized', async () => {
    const store = memoryStore(makeSession());
    const { fetchImpl } = refreshingFetch({ dataStatuses: [401, 401] });
    const client = new ApiClient({ baseUrl: 'http://api.test', store, fetchImpl, now: () => NOW });
    await expect(client.request({ path: '/admin/users' })).rejects.toBeInstanceOf(
      SessionExpiredError,
    );
    expect(store.current()).toBeNull();
  });

  it('does not treat an MFA challenge (401 MFA_INVALID) as an expired session', async () => {
    const store = memoryStore(makeSession());
    const fetchImpl = vi.fn(async () => jsonResponse({ code: 'MFA_INVALID' }, { status: 401 }));
    const client = new ApiClient({ baseUrl: 'http://api.test', store, fetchImpl, now: () => NOW });
    await expect(
      client.request({ method: 'POST', path: '/auth/mfa/disable', body: { password: 'x' } }),
    ).rejects.toMatchObject({ status: 401, code: 'MFA_INVALID' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(store.current()).not.toBeNull();
  });

  it('asks the caller to redirect when the cookie cannot be rewritten in this context', async () => {
    const store = memoryStore(makeSession({ accessExpiresAt: NOW - 1 }), false);
    const { fetchImpl } = refreshingFetch();
    const client = new ApiClient({ baseUrl: 'http://api.test', store, fetchImpl, now: () => NOW });
    await expect(client.request({ path: '/admin/users' })).rejects.toBeInstanceOf(
      SessionRefreshRequiredError,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('does not clear the session on transient refresh failures', async () => {
    const store = memoryStore(makeSession({ accessExpiresAt: NOW - 1 }));
    const { fetchImpl } = refreshingFetch({ refreshStatus: 503 });
    const client = new ApiClient({ baseUrl: 'http://api.test', store, fetchImpl, now: () => NOW });
    await expect(client.request({ path: '/admin/users' })).rejects.toMatchObject({ status: 503 });
    expect(store.current()).not.toBeNull();
  });
});

describe('refreshSession', () => {
  it('is single-flight: parallel callers share one rotation of the single-use refresh token', async () => {
    let refreshCalls = 0;
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return jsonResponse(
          authApiResponse('MODERATOR', { accessToken: 'a2', refreshToken: 'r2' }).tokens,
        );
      }
      return jsonResponse(authApiResponse('MODERATOR').user);
    });
    const session = makeSession();
    const opts = { baseUrl: 'http://api.test', fetchImpl, now: () => NOW };
    const results = await Promise.all([
      refreshSession(session, opts),
      refreshSession(session, opts),
      refreshSession(session, opts),
    ]);
    expect(refreshCalls).toBe(1);
    expect(results.every((r) => r?.refreshToken === 'r2')).toBe(true);
    // A late request that still carries the old cookie reuses the rotation instead of replaying the token.
    expect((await refreshSession(session, opts))?.accessToken).toBe('a2');
    expect(refreshCalls).toBe(1);
  });

  it('drops the session when the account lost staff access, and revokes the new tokens', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith('/auth/refresh')) return jsonResponse(authApiResponse('MODERATOR').tokens);
      if (u.endsWith('/me')) return jsonResponse(authApiResponse('USER').user);
      return new Response(null, { status: 204 });
    });
    const result = await refreshSession(makeSession(), {
      baseUrl: 'http://api.test',
      fetchImpl,
      now: () => NOW,
    });
    expect(result).toBeNull();
    expect(fetchImpl.mock.calls.some((c) => String(c[0]).endsWith('/auth/logout'))).toBe(true);
  });

  it('picks up a changed role from /me', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith('/auth/refresh')) return jsonResponse(authApiResponse('ADMIN').tokens);
      return jsonResponse(authApiResponse('ADMIN').user);
    });
    const result = await refreshSession(makeSession(), {
      baseUrl: 'http://api.test',
      fetchImpl,
      now: () => NOW,
    });
    expect(result?.user.role).toBe('ADMIN');
  });
});
