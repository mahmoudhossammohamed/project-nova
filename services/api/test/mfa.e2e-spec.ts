import { ErrorCode } from '@nova/shared-contracts';
import { timeStep, totpAt } from '../src/common/crypto';
import { as, createStaff } from './helpers/b4';
import { auth, createLoggedInUser, createUser, DEFAULT_PASSWORD, login } from './helpers/factories';
import { waitForMail } from './helpers/mail';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const API = '/api/v1';

describe('Two-factor authentication (e2e)', () => {
  let ctx: TestApp;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  const loginRequest = (identifier: string, extra: Record<string, unknown> = {}) =>
    ctx.http.post(`${API}/auth/login`).send({ identifier, password: DEFAULT_PASSWORD, ...extra });

  /** A TOTP code that has not been accepted yet: the next time step after the last one used. */
  const nextCode = async (userId: string, secret: string) => {
    const row = await ctx.prisma.userMfa.findUnique({ where: { userId } });
    const last = row?.lastUsedStep ? Number(row.lastUsedStep) : 0;
    const step = Math.max(timeStep(Date.now()), last + 1);
    // tolerate the ±1 step window: a code of a future step is accepted
    return { code: totpAt(secret, step), step };
  };

  async function enrol() {
    const me = await createLoggedInUser(ctx, { email: 'ada@example.com' });
    const setup = await auth(ctx.http.post(`${API}/auth/mfa/setup`), me.accessToken).expect(200);
    const secret = setup.body.secret as string;
    const code = totpAt(secret, timeStep(Date.now()));
    const enabled = await auth(ctx.http.post(`${API}/auth/mfa/enable`), me.accessToken)
      .send({ code })
      .expect(200);
    return { me, secret, recoveryCodes: enabled.body.recoveryCodes as string[], setup: setup.body };
  }

  describe('enrolment', () => {
    it.each(['setup', 'enable'])('requires verified email for %s', async (step) => {
      const me = await createLoggedInUser(ctx, { emailVerified: false });
      const res = await auth(ctx.http.post(`${API}/auth/mfa/${step}`), me.accessToken)
        .send(step === 'setup' ? {} : { code: '123456' })
        .expect(403);
      expect(res.body.code).toBe(ErrorCode.EMAIL_NOT_VERIFIED);
      expect(await ctx.prisma.userMfa.count()).toBe(0);
    });

    it('returns an otpauth URI, encrypts the secret at rest and only enforces MFA after confirmation', async () => {
      const me = await createLoggedInUser(ctx, { email: 'ada@example.com' });
      const setup = await auth(ctx.http.post(`${API}/auth/mfa/setup`), me.accessToken).expect(200);
      expect(setup.headers['cache-control']).toBe('no-store');
      expect(setup.body.otpauthUri).toContain(`secret=${setup.body.secret}`);
      expect(setup.body.otpauthUri).toContain('otpauth://totp/');
      expect(setup.body.accountName).toBe('ada@example.com');

      const row = await ctx.prisma.userMfa.findUniqueOrThrow({ where: { userId: me.user.id } });
      expect(row.secretEncrypted.startsWith('enc1:')).toBe(true);
      expect(row.secretEncrypted).not.toContain(setup.body.secret);
      expect(row.enabledAt).toBeNull();
      // not confirmed yet: password-only sign-in keeps working
      await loginRequest('ada@example.com').expect(200);
      expect((await auth(ctx.http.get(`${API}/auth/mfa`), me.accessToken)).body).toEqual({
        enabled: false,
        recoveryCodesRemaining: 0,
      });
    });

    it('rejects a wrong code, then enables, issues ten recovery codes and e-mails a notice', async () => {
      const me = await createLoggedInUser(ctx, { email: 'ada@example.com' });
      const setup = await auth(ctx.http.post(`${API}/auth/mfa/setup`), me.accessToken).expect(200);
      const wrong = await auth(ctx.http.post(`${API}/auth/mfa/enable`), me.accessToken)
        .send({ code: '000000' })
        .expect(401);
      expect(wrong.body.code).toBe(ErrorCode.MFA_INVALID);

      const ok = await auth(ctx.http.post(`${API}/auth/mfa/enable`), me.accessToken)
        .send({ code: totpAt(setup.body.secret, timeStep(Date.now())) })
        .expect(200);
      expect(ok.headers['cache-control']).toBe('no-store');
      expect(ok.body.recoveryCodes).toHaveLength(10);
      expect(new Set(ok.body.recoveryCodes).size).toBe(10);
      // recovery codes are stored hashed only
      const stored = await ctx.prisma.mfaRecoveryCode.findMany({ where: { userId: me.user.id } });
      expect(stored).toHaveLength(10);
      for (const code of ok.body.recoveryCodes as string[]) {
        expect(stored.some((row) => row.codeHash.includes(code.replace(/-/g, '')))).toBe(false);
      }
      const mail = await waitForMail(ctx, 'security-alert', 'ada@example.com');
      expect(mail.meta.variables.variant).toBe('mfa-enabled');
      expect((await auth(ctx.http.get(`${API}/auth/mfa`), me.accessToken)).body).toEqual({
        enabled: true,
        recoveryCodesRemaining: 10,
      });
      await auth(ctx.http.post(`${API}/auth/mfa/setup`), me.accessToken).expect(409);
      expect((await ctx.prisma.auditLog.count({ where: { action: 'auth.mfa_enabled' } })) > 0).toBe(
        true,
      );
    });

    it('revokes the other sessions of the account when MFA is enabled', async () => {
      const me = await createLoggedInUser(ctx, { email: 'ada@example.com' });
      const other = await login(ctx, 'ada@example.com');
      const setup = await auth(ctx.http.post(`${API}/auth/mfa/setup`), me.accessToken).expect(200);
      await auth(ctx.http.post(`${API}/auth/mfa/enable`), me.accessToken)
        .send({ code: totpAt(setup.body.secret, timeStep(Date.now())) })
        .expect(200);
      await auth(ctx.http.get(`${API}/me`), other.accessToken).expect(401);
      await ctx.http
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: other.refreshToken })
        .expect(401);
      await auth(ctx.http.get(`${API}/me`), me.accessToken).expect(200);
    });

    it('requires authentication for every MFA route', async () => {
      await ctx.http.get(`${API}/auth/mfa`).expect(401);
      await ctx.http.post(`${API}/auth/mfa/setup`).expect(401);
      await ctx.http.post(`${API}/auth/mfa/enable`).send({ code: '123456' }).expect(401);
      await ctx.http.post(`${API}/auth/mfa/disable`).send({}).expect(401);
    });
  });

  describe('sign-in', () => {
    it('answers MFA_REQUIRED after the correct password, without opening a session', async () => {
      const { me } = await enrol();
      const res = await loginRequest('ada@example.com').expect(401);
      expect(res.body.code).toBe(ErrorCode.MFA_REQUIRED);
      expect(res.body.tokens).toBeUndefined();
      expect(await ctx.prisma.refreshToken.count({ where: { userId: me.user.id } })).toBe(1);
      // a wrong password is still an ordinary credential failure and does not reveal MFA
      const bad = await ctx.http
        .post(`${API}/auth/login`)
        .send({ identifier: 'ada@example.com', password: 'Wrong-password-1' })
        .expect(401);
      expect(bad.body.code).toBe(ErrorCode.INVALID_CREDENTIALS);
    });

    it('signs in with a valid code, refuses a wrong one and refuses a replayed one', async () => {
      const { secret, me } = await enrol();
      const wrong = await loginRequest('ada@example.com', { mfaCode: '000000' }).expect(401);
      expect(wrong.body.code).toBe(ErrorCode.MFA_INVALID);

      const { code } = await nextCode(me.user.id, secret);
      const ok = await loginRequest('ada@example.com', { mfaCode: code }).expect(200);
      expect(ok.body.tokens.accessToken).toBeTruthy();
      expect(ok.body.user.mfaEnabled).toBe(true);

      // the very same code (same time step) cannot be used twice
      const replay = await loginRequest('ada@example.com', { mfaCode: code }).expect(401);
      expect(replay.body.code).toBe(ErrorCode.MFA_INVALID);
    });

    it('validates the shape of the code', async () => {
      await enrol();
      await loginRequest('ada@example.com', { mfaCode: '12345' }).expect(400);
      await loginRequest('ada@example.com', { mfaCode: 'abcdef' }).expect(400);
    });

    it('a recovery code works exactly once', async () => {
      const { recoveryCodes } = await enrol();
      const ok = await loginRequest('ada@example.com', { recoveryCode: recoveryCodes[0] }).expect(
        200,
      );
      expect(ok.body.tokens.accessToken).toBeTruthy();
      const again = await loginRequest('ada@example.com', {
        recoveryCode: recoveryCodes[0],
      }).expect(401);
      expect(again.body.code).toBe(ErrorCode.MFA_INVALID);
      // case and dashes do not matter, other codes still work
      await loginRequest('ada@example.com', {
        recoveryCode: recoveryCodes[1]!.replace(/-/g, '').toUpperCase(),
      }).expect(200);
      expect(
        await ctx.prisma.auditLog.count({ where: { action: 'auth.mfa_recovery_code_used' } }),
      ).toBe(2);
    });

    it('locks the second factor after too many failures (brute force), even for a correct code', async () => {
      const { secret, me } = await enrol();
      for (let i = 0; i < 5; i += 1) {
        await loginRequest('ada@example.com', { mfaCode: '000000' }).expect(401);
      }
      const locked = await loginRequest('ada@example.com', { mfaCode: '111111' }).expect(429);
      expect(locked.headers['retry-after']).toBeDefined();
      const { code } = await nextCode(me.user.id, secret);
      await loginRequest('ada@example.com', { mfaCode: code }).expect(429);
      expect(await ctx.prisma.auditLog.count({ where: { action: 'auth.mfa_locked_out' } })).toBe(1);
      expect(await ctx.prisma.auditLog.count({ where: { action: 'auth.mfa_failed' } })).toBe(5);
    });

    it('accounts without MFA are unaffected and ignore a supplied code', async () => {
      await createUser(ctx, { email: 'plain@example.com' });
      await loginRequest('plain@example.com', { mfaCode: '123456' }).expect(200);
    });
  });

  describe('changing the second factor', () => {
    it('disable needs the password AND a valid code; afterwards password-only sign-in works', async () => {
      const { me, secret } = await enrol();
      const without = await auth(ctx.http.post(`${API}/auth/mfa/disable`), me.accessToken)
        .send({ password: DEFAULT_PASSWORD })
        .expect(401);
      expect(without.body.code).toBe(ErrorCode.MFA_REQUIRED);
      const wrongPassword = await auth(ctx.http.post(`${API}/auth/mfa/disable`), me.accessToken)
        .send({ password: 'Wrong-password-1', mfaCode: totpAt(secret, timeStep(Date.now())) })
        .expect(403);
      expect(wrongPassword.body.code).toBe(ErrorCode.INVALID_CREDENTIALS);

      const { code } = await nextCode(me.user.id, secret);
      await auth(ctx.http.post(`${API}/auth/mfa/disable`), me.accessToken)
        .send({ password: DEFAULT_PASSWORD, mfaCode: code })
        .expect(204);
      expect(await ctx.prisma.userMfa.count({ where: { userId: me.user.id } })).toBe(0);
      expect(await ctx.prisma.mfaRecoveryCode.count({ where: { userId: me.user.id } })).toBe(0);
      await loginRequest('ada@example.com').expect(200);
      const mail = await waitForMail(ctx, 'security-alert', 'ada@example.com', 2);
      expect(mail.meta.variables.variant).toBe('mfa-disabled');
    });

    it('regenerating recovery codes invalidates the old ones', async () => {
      const { me, secret, recoveryCodes } = await enrol();
      const { code } = await nextCode(me.user.id, secret);
      const fresh = await auth(ctx.http.post(`${API}/auth/mfa/recovery-codes`), me.accessToken)
        .send({ password: DEFAULT_PASSWORD, mfaCode: code })
        .expect(200);
      expect(fresh.body.recoveryCodes).toHaveLength(10);
      await loginRequest('ada@example.com', { recoveryCode: recoveryCodes[0] }).expect(401);
      await loginRequest('ada@example.com', { recoveryCode: fresh.body.recoveryCodes[0] }).expect(
        200,
      );
    });

    it('cannot disable MFA of an account that has none', async () => {
      const me = await createLoggedInUser(ctx);
      const res = await auth(ctx.http.post(`${API}/auth/mfa/disable`), me.accessToken)
        .send({ password: DEFAULT_PASSWORD, mfaCode: '123456' })
        .expect(400);
      expect(res.body.code).toBe(ErrorCode.MFA_NOT_ENABLED);
    });
  });

  describe('staff accounts (STAFF_REQUIRE_MFA)', () => {
    let strict: TestApp;
    beforeAll(async () => {
      strict = await createTestApp({ env: { STAFF_REQUIRE_MFA: 'true' } });
    });
    afterAll(() => strict.close());
    beforeEach(() => resetDb(strict));

    it('blocks administrative routes until a second factor is enrolled; ordinary routes keep working', async () => {
      const staff = await createStaff(strict);
      const admin = as(strict, staff.admin);
      const blocked = await admin.get('/admin/users').expect(403);
      expect(blocked.body.code).toBe(ErrorCode.MFA_ENROLLMENT_REQUIRED);
      await admin.get('/me').expect(200);
      // regular users are never asked for MFA
      await as(strict, staff.user).get('/me').expect(200);

      const setup = await admin.post('/auth/mfa/setup').expect(200);
      await admin
        .post('/auth/mfa/enable', { code: totpAt(setup.body.secret, timeStep(Date.now())) })
        .expect(200);
      // the existing session now carries the MFA flag (state cache invalidated)
      await admin.get('/admin/users').expect(200);
    });

    it('every permission-protected route is covered, not just the user list', async () => {
      const staff = await createStaff(strict);
      for (const user of [staff.moderator, staff.admin, staff.superAdmin]) {
        const res = await as(strict, user).get('/admin/audit-logs');
        expect(res.status).toBe(403);
        expect(res.body.code).toBe(ErrorCode.MFA_ENROLLMENT_REQUIRED);
      }
    });
  });
});
