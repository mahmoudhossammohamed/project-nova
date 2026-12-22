// @vitest-environment node
import { Permission } from '@nova/shared-contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError, SessionExpiredError } from '@/lib/api/errors';
import { makeSession } from '@/test/factories';
import { suspendUserAction, banUserAction, restrictUserAction } from '@/actions/users';
import {
  disableMfaAction,
  enableMfaAction,
  regenerateRecoveryCodesAction,
} from '@/actions/security';
import { runAction } from './run-action';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getAdminApi: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('next/navigation', () => ({
  // Mirrors Next: framework control-flow errors (redirect/notFound) carry a NEXT_ digest and must propagate.
  unstable_rethrow: (e: unknown) => {
    if ((e as { digest?: string })?.digest?.startsWith('NEXT_')) throw e;
  },
}));
vi.mock('@/lib/auth/guards', () => ({ getSession: mocks.getSession }));
vi.mock('@/lib/api/server', () => ({ getAdminApi: mocks.getAdminApi }));
vi.mock('@/i18n/server', async () => {
  const { createTranslator } = await import('@/i18n/translate');
  return { getTranslator: async () => createTranslator('en') };
});

const schema = z.object({
  id: z.string().min(1),
  reason: z.string().min(3, 'validation.reasonMin'),
});
const role = (r: 'SUPPORT' | 'MODERATOR' | 'ADMIN' | 'SUPER_ADMIN' | 'USER') =>
  makeSession({ user: { ...makeSession().user, role: r } });

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.getAdminApi.mockReset().mockResolvedValue({});
  mocks.revalidatePath.mockReset();
});

describe('runAction', () => {
  it('answers SESSION_EXPIRED without a session and never calls the API', async () => {
    mocks.getSession.mockResolvedValue(null);
    const handler = vi.fn();
    const res = await runAction({ permission: Permission.USERS_BAN, schema, input: {}, handler });
    expect(res).toMatchObject({ ok: false, error: { code: 'SESSION_EXPIRED' } });
    expect(handler).not.toHaveBeenCalled();
  });

  it('blocks callers without the permission', async () => {
    mocks.getSession.mockResolvedValue(role('MODERATOR'));
    const handler = vi.fn();
    const res = await runAction({
      permission: Permission.USERS_BAN,
      schema,
      input: { id: 'u1', reason: 'abuse' },
      handler,
    });
    expect(res).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(handler).not.toHaveBeenCalled();
  });

  it('returns translated field errors for invalid input', async () => {
    mocks.getSession.mockResolvedValue(role('ADMIN'));
    const handler = vi.fn();
    const res = await runAction({
      permission: Permission.USERS_BAN,
      schema,
      input: { id: 'u1', reason: 'x' },
      handler,
    });
    expect(res).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    if (!res.ok) expect(res.error.fieldErrors?.reason).toMatch(/reason/i);
    expect(handler).not.toHaveBeenCalled();
  });

  it('runs the handler, revalidates and returns data', async () => {
    mocks.getSession.mockResolvedValue(role('ADMIN'));
    const handler = vi.fn(async () => 42);
    const res = await runAction({
      permission: Permission.USERS_BAN,
      schema,
      input: { id: 'u1', reason: 'abuse' },
      handler,
    });
    expect(res).toEqual({ ok: true, data: 42 });
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/', 'layout');
  });

  it('maps API errors to messages, codes, field errors and request ids', async () => {
    mocks.getSession.mockResolvedValue(role('ADMIN'));
    const handler = vi.fn(async () => {
      throw new ApiError(
        422,
        'VALIDATION_FAILED',
        'bad',
        [{ field: 'slug', message: 'already used' }],
        'req-9',
      );
    });
    const res = await runAction({
      permission: Permission.USERS_BAN,
      schema,
      input: { id: 'u1', reason: 'abuse' },
      handler,
    });
    expect(res).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        requestId: 'req-9',
        fieldErrors: { slug: 'already used' },
      },
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it('maps MFA_ENROLLMENT_REQUIRED to a dedicated code and message the UI can redirect on', async () => {
    mocks.getSession.mockResolvedValue(role('ADMIN'));
    const res = await runAction({
      permission: Permission.USERS_BAN,
      schema,
      input: { id: 'u1', reason: 'abuse' },
      handler: async () => {
        throw new ApiError(403, 'MFA_ENROLLMENT_REQUIRED', 'enrol first');
      },
    });
    expect(res).toMatchObject({
      ok: false,
      error: { code: 'MFA_ENROLLMENT_REQUIRED', message: expect.stringMatching(/two-factor/i) },
    });
  });

  it('lets any staff role run self-service actions that declare no permission', async () => {
    mocks.getSession.mockResolvedValue(role('SUPPORT'));
    const handler = vi.fn(async () => 'done');
    const res = await runAction({ schema: z.object({}), input: {}, handler });
    expect(res).toEqual({ ok: true, data: 'done' });
  });

  it('maps an expired session raised by the API client', async () => {
    mocks.getSession.mockResolvedValue(role('ADMIN'));
    const res = await runAction({
      permission: Permission.USERS_BAN,
      schema,
      input: { id: 'u1', reason: 'abuse' },
      handler: async () => {
        throw new SessionExpiredError();
      },
    });
    expect(res).toMatchObject({ ok: false, error: { code: 'SESSION_EXPIRED' } });
  });

  it('hides details of unexpected errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.getSession.mockResolvedValue(role('ADMIN'));
    const res = await runAction({
      permission: Permission.USERS_BAN,
      schema,
      input: { id: 'u1', reason: 'abuse' },
      handler: async () => {
        throw new Error('db password is hunter2');
      },
    });
    expect(res).toMatchObject({ ok: false, error: { code: 'INTERNAL_ERROR' } });
    expect(JSON.stringify(res)).not.toContain('hunter2');
  });
});

describe('framework control flow', () => {
  it('does not swallow redirects thrown inside a handler', async () => {
    mocks.getSession.mockResolvedValue(role('ADMIN'));
    const redirect = Object.assign(new Error('NEXT_REDIRECT'), {
      digest: 'NEXT_REDIRECT;replace;/x;307',
    });
    await expect(
      runAction({
        permission: Permission.USERS_BAN,
        schema,
        input: { id: 'u1', reason: 'abuse' },
        handler: async () => {
          throw redirect;
        },
      }),
    ).rejects.toBe(redirect);
  });
});

describe('user actions', () => {
  const future = new Date(Date.now() + 3 * 86_400_000).toISOString();

  it('forces moderators to give an end date when suspending (contract §7)', async () => {
    mocks.getSession.mockResolvedValue(role('MODERATOR'));
    const suspend = vi.fn();
    mocks.getAdminApi.mockResolvedValue({ users: { suspend } });
    const res = await suspendUserAction({ id: 'u1', reason: 'harassment' });
    expect(res).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', fieldErrors: { until: expect.any(String) } },
    });
    expect(suspend).not.toHaveBeenCalled();
  });

  it('lets moderators suspend temporarily and admins indefinitely', async () => {
    const suspend = vi.fn(async () => undefined);
    mocks.getAdminApi.mockResolvedValue({ users: { suspend } });
    mocks.getSession.mockResolvedValue(role('MODERATOR'));
    expect((await suspendUserAction({ id: 'u1', reason: 'harassment', until: future })).ok).toBe(
      true,
    );
    expect(suspend).toHaveBeenLastCalledWith('u1', { reason: 'harassment', until: future });
    mocks.getSession.mockResolvedValue(role('ADMIN'));
    expect((await suspendUserAction({ id: 'u1', reason: 'harassment' })).ok).toBe(true);
    expect(suspend).toHaveBeenLastCalledWith('u1', { reason: 'harassment' });
  });

  it('only admins may ban', async () => {
    const ban = vi.fn(async () => undefined);
    mocks.getAdminApi.mockResolvedValue({ users: { ban } });
    mocks.getSession.mockResolvedValue(role('MODERATOR'));
    expect(await banUserAction({ id: 'u1', reason: 'spam network' })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    mocks.getSession.mockResolvedValue(role('ADMIN'));
    expect((await banUserAction({ id: 'u1', reason: 'spam network' })).ok).toBe(true);
    expect(ban).toHaveBeenCalledTimes(1);
  });

  it('restricts through POST /admin/users/:id/restrict for moderators and admins, not support', async () => {
    const restrict = vi.fn(async () => undefined);
    mocks.getAdminApi.mockResolvedValue({ users: { restrict } });
    mocks.getSession.mockResolvedValue(role('SUPPORT'));
    expect(await restrictUserAction({ id: 'u1', reason: 'spam links' })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(restrict).not.toHaveBeenCalled();

    mocks.getSession.mockResolvedValue(role('MODERATOR'));
    expect(await restrictUserAction({ id: 'u1', reason: 'x' })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', fieldErrors: { reason: expect.any(String) } },
    });
    expect((await restrictUserAction({ id: 'u1', reason: 'spam links' })).ok).toBe(true);
    expect(restrict).toHaveBeenCalledWith('u1', { reason: 'spam links' });
  });
});

describe('security actions', () => {
  it('sends the password with exactly one second factor, normalising the code', async () => {
    const disable = vi.fn(async () => undefined);
    const regenerate = vi.fn(async () => ({ recoveryCodes: ['a-b', 'c-d'] }));
    mocks.getAdminApi.mockResolvedValue({ mfa: { disable, regenerateRecoveryCodes: regenerate } });
    mocks.getSession.mockResolvedValue(role('SUPPORT'));

    expect((await disableMfaAction({ password: 'pw', mfaCode: '123 456' })).ok).toBe(true);
    expect(disable).toHaveBeenLastCalledWith({ password: 'pw', mfaCode: '123456' });

    const res = await regenerateRecoveryCodesAction({
      password: 'pw',
      recoveryCode: ' abcd-efgh ',
    });
    expect(res).toEqual({ ok: true, data: { recoveryCodes: ['a-b', 'c-d'] } });
    expect(regenerate).toHaveBeenLastCalledWith({ password: 'pw', recoveryCode: 'abcd-efgh' });
  });

  it('rejects missing or malformed factors without calling the API', async () => {
    const disable = vi.fn();
    mocks.getAdminApi.mockResolvedValue({ mfa: { disable } });
    mocks.getSession.mockResolvedValue(role('ADMIN'));
    expect(await disableMfaAction({ password: 'pw' })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', fieldErrors: { mfaCode: expect.any(String) } },
    });
    expect(await disableMfaAction({ password: 'pw', mfaCode: '12345' })).toMatchObject({
      ok: false,
      error: { fieldErrors: { mfaCode: expect.any(String) } },
    });
    expect(await disableMfaAction({ password: '', mfaCode: '123456' })).toMatchObject({
      ok: false,
      error: { fieldErrors: { password: expect.any(String) } },
    });
    expect(disable).not.toHaveBeenCalled();
  });

  it('enables MFA with a normalised six-digit code and returns the recovery codes once', async () => {
    const enable = vi.fn(async () => ({ recoveryCodes: ['r1'] }));
    mocks.getAdminApi.mockResolvedValue({ mfa: { enable } });
    mocks.getSession.mockResolvedValue(role('SUPPORT'));
    expect(await enableMfaAction({ code: '654 321' })).toEqual({
      ok: true,
      data: { recoveryCodes: ['r1'] },
    });
    expect(enable).toHaveBeenCalledWith({ code: '654321' });
    expect((await enableMfaAction({ code: 'abc' })).ok).toBe(false);
  });

  it('surfaces a wrong code as MFA_INVALID with a readable message', async () => {
    mocks.getAdminApi.mockResolvedValue({
      mfa: {
        enable: async () => {
          throw new ApiError(401, 'MFA_INVALID', 'invalid');
        },
      },
    });
    mocks.getSession.mockResolvedValue(role('ADMIN'));
    expect(await enableMfaAction({ code: '123456' })).toMatchObject({
      ok: false,
      error: { code: 'MFA_INVALID', message: expect.stringMatching(/not valid/i) },
    });
  });
});
