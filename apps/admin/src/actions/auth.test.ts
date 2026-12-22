// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEnvCache } from '@/lib/env';
import { decryptSession } from '@/lib/auth/session';
import { authApiResponse, jsonResponse, TEST_SECRET } from '@/test/factories';

const jar = vi.hoisted(() => ({ set: vi.fn(), get: vi.fn() }));
const redirectMock = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${url}` });
  }),
);
vi.mock('next/headers', () => ({
  cookies: async () => jar,
  headers: async () => new Headers({ 'x-forwarded-for': '203.0.113.9', 'x-request-id': 'req-1' }),
}));
vi.mock('next/navigation', () => ({ redirect: redirectMock }));

import { loginAction } from './auth';

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
}

function stubApi(login: Response) {
  const fetchMock = vi.fn(async (url: string | URL | Request) =>
    String(url).endsWith('/auth/login') ? login : new Response(null, { status: 204 }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

let n = 0;
const uniqueId = () => `staff-${++n}`;

beforeEach(() => {
  vi.stubEnv('API_BASE_URL', 'http://api.test');
  vi.stubEnv('ADMIN_SESSION_SECRET', TEST_SECRET);
  vi.stubEnv('NODE_ENV', 'test');
  resetEnvCache();
  jar.set.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetEnvCache();
});

describe('loginAction', () => {
  it('sets an encrypted httpOnly session cookie and redirects to a safe returnTo', async () => {
    stubApi(jsonResponse(authApiResponse('MODERATOR')));
    await expect(
      loginAction(
        {},
        form({ identifier: uniqueId(), password: 'pw-123456', returnTo: '/users?page=2' }),
      ),
    ).rejects.toMatchObject({ digest: 'NEXT_REDIRECT;replace;/users?page=2' });

    expect(jar.set).toHaveBeenCalledTimes(1);
    const [name, value, attrs] = jar.set.mock.calls[0]!;
    expect(name).toMatch(/nova_admin_session$/);
    expect(attrs).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });
    expect(value).not.toContain('new-access');
    const decoded = await decryptSession(value, TEST_SECRET);
    expect(decoded?.user.role).toBe('MODERATOR');
    expect(decoded?.accessToken).toBe('new-access');
  });

  it('never redirects to external or protocol-relative return targets', async () => {
    stubApi(jsonResponse(authApiResponse('ADMIN')));
    await expect(
      loginAction(
        {},
        form({ identifier: uniqueId(), password: 'pw-123456', returnTo: '//evil.example/x' }),
      ),
    ).rejects.toMatchObject({ digest: 'NEXT_REDIRECT;replace;/' });
  });

  it('rejects non-staff users with the generic error and sets no cookie', async () => {
    stubApi(jsonResponse(authApiResponse('USER')));
    const id = uniqueId();
    const state = await loginAction({}, form({ identifier: id, password: 'pw-123456' }));
    expect(state).toEqual({ error: 'invalid', identifier: id });
    expect(jar.set).not.toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it('returns field errors without calling the API for empty input', async () => {
    const fetchMock = stubApi(jsonResponse({}));
    const state = await loginAction({}, form({ identifier: '', password: '' }));
    expect(state.error).toBe('validation');
    expect(state.fieldErrors).toHaveProperty('identifier');
    expect(state.fieldErrors).toHaveProperty('password');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throttles repeated attempts for the same identifier before reaching the API', async () => {
    const fetchMock = stubApi(jsonResponse({ code: 'INVALID_CREDENTIALS' }, { status: 401 }));
    const id = uniqueId();
    const results = [];
    for (let i = 0; i < 9; i++) {
      results.push(await loginAction({}, form({ identifier: id, password: 'wrong-pass' })));
    }
    expect(results.slice(0, 8).every((r) => r.error === 'invalid')).toBe(true);
    expect(results[8]?.error).toBe('rate_limited');
    expect(fetchMock).toHaveBeenCalledTimes(8);
  });
});

describe('loginAction with two-factor authentication', () => {
  const loginBody = (fetchMock: ReturnType<typeof stubApi>, call = 0) => {
    const init = (fetchMock.mock.calls[call] as unknown as [string, RequestInit])[1];
    return JSON.parse(String(init.body)) as Record<string, unknown>;
  };

  it('asks for the second step when the API answers MFA_REQUIRED, without leaking the password', async () => {
    stubApi(jsonResponse({ code: 'MFA_REQUIRED' }, { status: 401 }));
    const id = uniqueId();
    const state = await loginAction({}, form({ identifier: id, password: 'pw-123456' }));
    expect(state).toEqual({ error: 'mfa_required', identifier: id, mfa: true });
    expect(JSON.stringify(state)).not.toContain('pw-123456');
    expect(jar.set).not.toHaveBeenCalled();
  });

  it('signs in when the second step carries a valid code (spaces tolerated)', async () => {
    const fetchMock = stubApi(jsonResponse(authApiResponse('SUPPORT')));
    await expect(
      loginAction(
        {},
        form({
          identifier: uniqueId(),
          password: 'pw-123456',
          mfaCode: '123 456',
          returnTo: '/users',
        }),
      ),
    ).rejects.toMatchObject({ digest: 'NEXT_REDIRECT;replace;/users' });
    expect(loginBody(fetchMock)).toMatchObject({ password: 'pw-123456', mfaCode: '123456' });
    const decoded = await decryptSession(jar.set.mock.calls[0]![1], TEST_SECRET);
    expect(decoded?.user.role).toBe('SUPPORT');
  });

  it('forwards a recovery code instead of the authenticator code', async () => {
    const fetchMock = stubApi(jsonResponse(authApiResponse('ADMIN')));
    await expect(
      loginAction(
        {},
        form({ identifier: uniqueId(), password: 'pw-123456', recoveryCode: ' abcd-efgh-ijkl ' }),
      ),
    ).rejects.toMatchObject({ digest: expect.stringContaining('NEXT_REDIRECT') });
    const body = loginBody(fetchMock);
    expect(body).toMatchObject({ recoveryCode: 'abcd-efgh-ijkl' });
    expect(body).not.toHaveProperty('mfaCode');
  });

  it('keeps the code step and reports MFA_INVALID for a wrong code', async () => {
    stubApi(jsonResponse({ code: 'MFA_INVALID' }, { status: 401 }));
    const id = uniqueId();
    const state = await loginAction(
      {},
      form({ identifier: id, password: 'pw-123456', mfaCode: '000000' }),
    );
    expect(state).toEqual({ error: 'mfa_invalid', identifier: id, mfa: true });
    expect(jar.set).not.toHaveBeenCalled();
  });

  it('keeps the code step on rate limiting and on a malformed or missing code, without calling the API', async () => {
    const fetchMock = stubApi(jsonResponse({ code: 'RATE_LIMITED' }, { status: 429 }));
    const id = uniqueId();
    expect(
      await loginAction({}, form({ identifier: id, password: 'pw-123456', mfaCode: '123456' })),
    ).toMatchObject({ error: 'rate_limited', mfa: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const malformed = await loginAction(
      {},
      form({ identifier: id, password: 'pw-123456', mfaCode: '12ab' }),
    );
    expect(malformed).toMatchObject({ error: 'validation', mfa: true });
    expect(malformed.fieldErrors).toHaveProperty('mfaCode');
    const empty = await loginAction(
      {},
      form({ identifier: id, password: 'pw-123456', mfaCode: '' }),
    );
    expect(empty).toMatchObject({ error: 'validation', mfa: true });
    expect(empty.fieldErrors).toHaveProperty('mfaCode');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
