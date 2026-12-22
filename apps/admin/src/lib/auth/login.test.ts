// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { authApiResponse, jsonResponse, NOW } from '@/test/factories';
import { authenticateStaff } from './login';

const base = { baseUrl: 'http://api.test', identifier: 'staff', password: 'pw-123456', now: NOW };

function mockFetch(login: Response) {
  return vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/auth/login')) return login;
    return new Response(null, { status: 204 });
  });
}

describe('authenticateStaff', () => {
  it.each(['SUPPORT', 'MODERATOR', 'ADMIN', 'SUPER_ADMIN'])(
    'creates a session for %s',
    async (role) => {
      const fetchImpl = mockFetch(jsonResponse(authApiResponse(role)));
      const result = await authenticateStaff({ ...base, fetchImpl });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.session.user.role).toBe(role);
      expect(result.session.accessToken).toBe('new-access');
      expect(result.session.accessExpiresAt).toBe(NOW + 900_000);
      const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe('http://api.test/api/v1/auth/login');
      expect(JSON.parse(String(init.body))).toMatchObject({
        identifier: 'staff',
        password: 'pw-123456',
      });
    },
  );

  it('rejects regular users with the same generic outcome and revokes the remote session', async () => {
    const fetchImpl = mockFetch(jsonResponse(authApiResponse('USER')));
    const result = await authenticateStaff({ ...base, fetchImpl });
    expect(result).toEqual({ ok: false, reason: 'invalid' });
    const urls = fetchImpl.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.endsWith('/auth/logout'))).toBe(true);
  });

  it('rejects staff accounts that are not active', async () => {
    const fetchImpl = mockFetch(jsonResponse(authApiResponse('ADMIN', { status: 'SUSPENDED' })));
    expect(await authenticateStaff({ ...base, fetchImpl })).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('maps wrong credentials to the same failure as non-staff', async () => {
    const fetchImpl = mockFetch(jsonResponse({ code: 'INVALID_CREDENTIALS' }, { status: 401 }));
    expect(await authenticateStaff({ ...base, fetchImpl })).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('reports MFA_REQUIRED and MFA_INVALID as their own outcomes', async () => {
    expect(
      await authenticateStaff({
        ...base,
        fetchImpl: mockFetch(jsonResponse({ code: 'MFA_REQUIRED' }, { status: 401 })),
      }),
    ).toEqual({ ok: false, reason: 'mfa_required' });
    expect(
      await authenticateStaff({
        ...base,
        fetchImpl: mockFetch(jsonResponse({ code: 'MFA_INVALID' }, { status: 401 })),
      }),
    ).toEqual({ ok: false, reason: 'mfa_invalid' });
  });

  it('sends the authenticator code or, alternatively, the recovery code', async () => {
    const body = async (extra: { mfaCode?: string; recoveryCode?: string }) => {
      const fetchImpl = mockFetch(jsonResponse(authApiResponse('ADMIN')));
      await authenticateStaff({ ...base, ...extra, fetchImpl });
      const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
      return JSON.parse(String(init.body)) as Record<string, unknown>;
    };
    expect(await body({})).not.toHaveProperty('mfaCode');
    expect(await body({ mfaCode: '123456' })).toMatchObject({ mfaCode: '123456' });
    const recovery = await body({ recoveryCode: 'abcd-efgh' });
    expect(recovery).toMatchObject({ recoveryCode: 'abcd-efgh' });
    expect(recovery).not.toHaveProperty('mfaCode');
  });

  it('keeps rate limiting distinct for MFA attempts (429)', async () => {
    const fetchImpl = mockFetch(jsonResponse({ code: 'RATE_LIMITED' }, { status: 429 }));
    expect(await authenticateStaff({ ...base, mfaCode: '123456', fetchImpl })).toEqual({
      ok: false,
      reason: 'rate_limited',
    });
  });

  it('surfaces rate limiting with Retry-After', async () => {
    const fetchImpl = mockFetch(
      jsonResponse({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'retry-after': '42' } }),
    );
    expect(await authenticateStaff({ ...base, fetchImpl })).toEqual({
      ok: false,
      reason: 'rate_limited',
      retryAfterSeconds: 42,
    });
  });

  it('reports an unavailable API for network errors, 5xx and malformed bodies', async () => {
    const down = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    expect(await authenticateStaff({ ...base, fetchImpl: down })).toEqual({
      ok: false,
      reason: 'unavailable',
    });
    expect(
      await authenticateStaff({
        ...base,
        fetchImpl: mockFetch(new Response('boom', { status: 502 })),
      }),
    ).toEqual({ ok: false, reason: 'unavailable' });
    expect(
      await authenticateStaff({
        ...base,
        fetchImpl: mockFetch(jsonResponse({ unexpected: true })),
      }),
    ).toEqual({ ok: false, reason: 'unavailable' });
  });
});
