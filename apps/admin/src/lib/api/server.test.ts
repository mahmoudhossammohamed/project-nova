// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './errors';

const mocks = vi.hoisted(() => ({ path: '/users' }));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-nova-path': mocks.path }),
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${url}` });
  },
  unstable_rethrow: (e: unknown) => {
    if ((e as { digest?: string })?.digest?.startsWith('NEXT_')) throw e;
  },
}));
vi.mock('@/lib/auth/cookie-store', () => ({ createCookieSessionStore: async () => ({}) }));
vi.mock('@/lib/env', () => ({ getEnv: () => ({ apiBaseUrl: 'http://api.test' }) }));
vi.mock('@/i18n/server', () => ({ getLocale: async () => 'en' }));

import { load } from './server';

beforeEach(() => {
  mocks.path = '/users';
});

describe('load', () => {
  it('redirects to the security page with the banner reason on MFA_ENROLLMENT_REQUIRED', async () => {
    await expect(
      load(async () => {
        throw new ApiError(403, 'MFA_ENROLLMENT_REQUIRED', 'enrol first');
      }),
    ).rejects.toMatchObject({
      digest: 'NEXT_REDIRECT;replace;/account/security?reason=mfa-required',
    });
  });

  it('does not loop when already on the security page', async () => {
    mocks.path = '/account/security';
    const result = await load(async () => {
      throw new ApiError(403, 'MFA_ENROLLMENT_REQUIRED', 'enrol first');
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'MFA_ENROLLMENT_REQUIRED' } });
  });

  it('keeps returning other API errors as error views', async () => {
    const result = await load(async () => {
      throw new ApiError(403, 'INSUFFICIENT_PERMISSIONS', 'nope');
    });
    expect(result).toMatchObject({ ok: false, error: { status: 403 } });
  });
});
