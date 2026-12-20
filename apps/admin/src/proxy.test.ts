// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptSession } from '@/lib/auth/session';
import { resetEnvCache } from '@/lib/env';
import { makeSession, TEST_SECRET } from '@/test/factories';
import { proxy } from './proxy';

const COOKIE = 'nova_admin_session';
const MAX = 12 * 3_600_000;

function req(
  path: string,
  init: { method?: string; headers?: Record<string, string>; cookie?: string } = {},
) {
  const headers = new Headers({ host: 'localhost:3100', ...init.headers });
  if (init.cookie) headers.set('cookie', `${COOKIE}=${init.cookie}`);
  return new NextRequest(`http://localhost:3100${path}`, { method: init.method ?? 'GET', headers });
}

async function cookieFor(overrides = {}) {
  const session = makeSession({
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
    accessExpiresAt: Date.now() + 600_000,
    ...overrides,
  });
  return encryptSession(session, { secret: TEST_SECRET, maxSessionMs: MAX });
}

beforeEach(() => {
  vi.stubEnv('API_BASE_URL', 'http://api.test');
  vi.stubEnv('ADMIN_SESSION_SECRET', TEST_SECRET);
  vi.stubEnv('NODE_ENV', 'test');
  resetEnvCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe('proxy', () => {
  it('redirects anonymous navigation to /login keeping the return path', async () => {
    const res = await proxy(req('/users?page=2'));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('returnTo')).toBe('/users?page=2');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('serves the login page anonymously with a nonce CSP', async () => {
    const res = await proxy(req('/login'));
    expect(res.status).toBe(200);
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    expect(res.headers.get('x-middleware-request-x-nonce')).toBeTruthy();
  });

  it('keeps the health check public', async () => {
    expect((await proxy(req('/api/health'))).status).toBe(200);
  });

  it('answers 401 (not an HTML redirect) to unauthenticated mutations', async () => {
    const res = await proxy(
      req('/users/u1', { method: 'POST', headers: { origin: 'http://localhost:3100' } }),
    );
    expect(res.status).toBe(401);
  });

  it('rejects cross-origin mutations before looking at the session', async () => {
    const cookie = await cookieFor();
    const res = await proxy(
      req('/users/u1', { method: 'POST', headers: { origin: 'https://evil.test' }, cookie }),
    );
    expect(res.status).toBe(403);
  });

  it('lets an authenticated request through and forwards the request id', async () => {
    const cookie = await cookieFor();
    const res = await proxy(req('/users', { cookie, headers: { 'x-request-id': 'req-abcdefgh' } }));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-request-id')).toBe('req-abcdefgh');
    expect(res.headers.get('location')).toBeNull();
  });

  it('replaces malformed client request ids', async () => {
    const res = await proxy(req('/login', { headers: { 'x-request-id': 'bad id with spaces' } }));
    expect(res.headers.get('x-request-id')).not.toBe('bad id with spaces');
  });

  it('sends signed-in users away from /login', async () => {
    const cookie = await cookieFor();
    const res = await proxy(req('/login?returnTo=/audit-log', { cookie }));
    expect(new URL(res.headers.get('location') ?? '').pathname).toBe('/audit-log');
  });

  it('does not follow an open-redirect return path', async () => {
    const cookie = await cookieFor();
    const res = await proxy(req('/login?returnTo=//evil.test', { cookie }));
    expect(new URL(res.headers.get('location') ?? '').pathname).toBe('/');
  });

  it('expires idle sessions and clears the cookie', async () => {
    const cookie = await cookieFor({ lastActivityAt: Date.now() - 31 * 60_000 });
    const res = await proxy(req('/users', { cookie }));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location') ?? '').searchParams.get('reason')).toBe('idle');
    expect(res.headers.get('set-cookie')).toMatch(new RegExp(`${COOKIE}=;`));
  });

  it('rejects tampered cookies', async () => {
    const cookie = await cookieFor();
    const res = await proxy(req('/users', { cookie: `${cookie}tampered` }));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location') ?? '').pathname).toBe('/login');
  });

  it('rotates tokens near expiry and persists them in a fresh httpOnly cookie', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      const json = (b: unknown) =>
        new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });
      if (u.endsWith('/auth/refresh')) {
        return json({ accessToken: 'rotated', refreshToken: 'rotated-refresh', expiresIn: 900 });
      }
      return json({
        id: 'u1',
        email: 'mod@example.com',
        username: 'mod',
        role: 'MODERATOR',
        status: 'ACTIVE',
        profile: { displayName: 'M' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const cookie = await cookieFor({
      accessExpiresAt: Date.now() + 10_000,
      refreshToken: 'refresh-proxy',
    });
    const res = await proxy(req('/users', { cookie }));
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${COOKIE}=`);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=lax/i);
    expect(setCookie).not.toContain('rotated');
    vi.unstubAllGlobals();
  });

  it('signs the user out when the refresh token is rejected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 401 })),
    );
    const cookie = await cookieFor({
      accessExpiresAt: Date.now() + 5_000,
      refreshToken: 'refresh-rejected',
    });
    const res = await proxy(req('/users', { cookie }));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location') ?? '').searchParams.get('reason')).toBe('expired');
    vi.unstubAllGlobals();
  });

  it('fails closed when the environment is misconfigured', async () => {
    vi.stubEnv('ADMIN_SESSION_SECRET', 'short');
    resetEnvCache();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await proxy(req('/login'))).status).toBe(500);
  });
});
