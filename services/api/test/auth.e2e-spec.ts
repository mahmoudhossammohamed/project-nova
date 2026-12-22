import { createHash } from 'node:crypto';
import { ErrorCode } from '@nova/shared-contracts';
import { AuthTokenType } from '../src/generated/prisma/client';
import {
  auth,
  createUser,
  DEFAULT_PASSWORD,
  expectFactorsCleared,
  login,
  seedLegacyFactors,
  type Tokens,
} from './helpers/factories';
import { mailToken, waitForMail } from './helpers/mail';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

describe('auth', () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
  });

  const register = (overrides: Record<string, unknown> = {}) =>
    ctx.http.post('/api/v1/auth/register').send({
      email: 'Ada@Example.com',
      username: 'Ada.Lovelace',
      password: DEFAULT_PASSWORD,
      displayName: 'Ada Lovelace',
      ...overrides,
    });

  const refresh = (refreshToken: string) =>
    ctx.http.post('/api/v1/auth/refresh').send({ refreshToken });

  describe('POST /auth/register', () => {
    it('creates user, profile and settings, stores lowercase identifiers and returns tokens', async () => {
      const res = await register().expect(201);
      expect(res.body.user).toMatchObject({
        email: 'ada@example.com',
        username: 'ada.lovelace',
        role: 'USER',
        status: 'ACTIVE',
        emailVerified: false,
        profile: { displayName: 'Ada Lovelace' },
      });
      expect(res.body.user).not.toHaveProperty('passwordHash');
      expect(res.body.tokens).toMatchObject({ tokenType: 'Bearer', expiresIn: 900 });
      expect(res.body.tokens.refreshToken.length).toBeGreaterThanOrEqual(43);

      const row = await ctx.prisma.user.findUniqueOrThrow({
        where: { email: 'ada@example.com' },
        include: { profile: true, settings: true },
      });
      expect(row.profile).not.toBeNull();
      expect(row.settings).not.toBeNull();
      expect(row.passwordHash.startsWith('$argon2id$')).toBe(true);
      await auth(ctx.http.get('/api/v1/me'), res.body.tokens.accessToken).expect(200);
    });

    it('sends a verification mail with web and deep links', async () => {
      await register().expect(201);
      const mail = await waitForMail(ctx, 'verify-email', 'ada@example.com');
      expect(mail.meta.links[0]).toMatch(/^http:\/\/app\.test\/verify-email\?token=/);
      expect(mail.meta.links.some((l) => l.startsWith('nova://verify-email?token='))).toBe(true);
    });

    it('defaults the display name to the username', async () => {
      const res = await register({ displayName: undefined }).expect(201);
      expect(res.body.user.profile.displayName).toBe('ada.lovelace');
    });

    it.each([
      ['EMAIL_TAKEN', { username: 'someone.else' }],
      ['USERNAME_TAKEN', { email: 'other@example.com' }],
    ])('rejects duplicates with 409 %s (case-insensitive)', async (code, overrides) => {
      await register().expect(201);
      const res = await register({
        email: 'ADA@example.com',
        username: 'ADA.LOVELACE',
        ...overrides,
      }).expect(409);
      expect(res.body.code).toBe(code);
    });

    it.each([
      'admin',
      'support',
      'ab',
      'has space',
      '.leading',
      'trailing_',
      'dou..ble',
      'deleted_x1',
    ])('rejects the username %p', async (username) => {
      const res = await register({ username }).expect(400);
      expect(res.body.code).toBe(ErrorCode.VALIDATION_FAILED);
      expect(res.body.details[0].field).toBe('username');
    });

    it.each(['short1', 'nodigitshere', '12345678'])(
      'rejects the weak password %p',
      async (password) => {
        const res = await register({ password }).expect(400);
        expect(res.body.code).toBe(ErrorCode.WEAK_PASSWORD);
      },
    );

    it('creates exactly one user under concurrent identical registrations', async () => {
      const results = await Promise.all([register(), register(), register()]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      expect(await ctx.prisma.user.count()).toBe(1);
    });

    it('is closed by the registration.open setting', async () => {
      const settings = ctx.get<import('../src/common/settings').AppSettingsService>(
        (await import('../src/common/settings')).AppSettingsService,
      );
      await settings.set('registration.open', false, null);
      const res = await register().expect(403);
      expect(res.body.code).toBe(ErrorCode.FORBIDDEN);
    });
  });

  describe('POST /auth/login', () => {
    it('accepts email or username (any case) and records the device', async () => {
      const { user, password } = await createUser(ctx, {
        username: 'grace',
        email: 'grace@example.com',
      });
      const byEmail = await ctx.http
        .post('/api/v1/auth/login')
        .set('User-Agent', 'jest-agent')
        .send({ identifier: 'Grace@Example.com', password, deviceName: 'Pixel 9' })
        .expect(200);
      expect(byEmail.body.user.id).toBe(user.id);
      await ctx.http.post('/api/v1/auth/login').send({ identifier: 'GRACE', password }).expect(200);
      await ctx.http.post('/api/v1/auth/login').send({ username: 'grace', password }).expect(200);
      await ctx.http
        .post('/api/v1/auth/login')
        .send({ email: 'grace@example.com', password })
        .expect(200);
      const stored = await ctx.prisma.refreshToken.findMany({ where: { userId: user.id } });
      expect(stored).toHaveLength(4);
      expect(stored.some((t) => t.deviceName === 'Pixel 9' && t.userAgent === 'jest-agent')).toBe(
        true,
      );
    });

    it('answers unknown users and wrong passwords identically', async () => {
      await createUser(ctx, { username: 'grace' });
      const wrongPassword = await ctx.http
        .post('/api/v1/auth/login')
        .send({ identifier: 'grace', password: 'Wrong-password-1' })
        .expect(401);
      const unknownUser = await ctx.http
        .post('/api/v1/auth/login')
        .send({ identifier: 'nobody', password: 'Wrong-password-1' })
        .expect(401);
      for (const res of [wrongPassword, unknownUser]) {
        expect(res.body.code).toBe(ErrorCode.INVALID_CREDENTIALS);
      }
      expect(wrongPassword.body.message).toBe(unknownUser.body.message);
    });

    it('requires an identifier', async () => {
      const res = await ctx.http.post('/api/v1/auth/login').send({ password: 'x' }).expect(400);
      expect(res.body.code).toBe(ErrorCode.VALIDATION_FAILED);
    });

    it('locks the account + IP after repeated failures, even for the right password, then recovers', async () => {
      const { password } = await createUser(ctx, { username: 'grace' });
      const attempt = (pw: string) =>
        ctx.http.post('/api/v1/auth/login').send({ identifier: 'grace', password: pw });
      for (let i = 0; i < 5; i += 1) await attempt('Wrong-password-1').expect(401);
      const blocked = await attempt(password).expect(429);
      expect(blocked.body.code).toBe(ErrorCode.RATE_LIMITED);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      // another account is unaffected
      const other = await createUser(ctx, { username: 'other' });
      await ctx.http
        .post('/api/v1/auth/login')
        .send({ identifier: 'other', password: other.password })
        .expect(200);
      // the lock disappears when the window expires
      const keys = await ctx.redis.client.keys('auth:login-fail:*');
      expect(keys.length).toBeGreaterThan(0);
      await ctx.redis.client.del(...keys);
      await attempt(password).expect(200);
    });

    it('does not expose which half of the credentials was wrong on suspended or banned accounts', async () => {
      await createUser(ctx, { username: 'banned1', status: 'BANNED' });
      const res = await ctx.http
        .post('/api/v1/auth/login')
        .send({ identifier: 'banned1', password: 'Wrong-password-1' })
        .expect(401);
      expect(res.body.code).toBe(ErrorCode.INVALID_CREDENTIALS);
    });

    it('rehashes passwords stored with weaker argon2 parameters', async () => {
      const { user, password } = await createUser(ctx, { username: 'grace' });
      const weak = await (
        await import('argon2')
      ).hash(password, {
        type: 2,
        memoryCost: 512,
        timeCost: 1,
        parallelism: 1,
      });
      await ctx.prisma.user.update({ where: { id: user.id }, data: { passwordHash: weak } });
      await login(ctx, 'grace', password);
      const after = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(after.passwordHash).not.toBe(weak);
      await login(ctx, 'grace', password);
    });

    it('lets suspended and banned accounts authenticate (restricted at the guard, see restricted spec)', async () => {
      await createUser(ctx, {
        username: 'susp',
        status: 'SUSPENDED',
        suspendedUntil: new Date(Date.now() + 3_600_000),
      });
      await createUser(ctx, { username: 'banned', status: 'BANNED' });
      await ctx.http
        .post('/api/v1/auth/login')
        .send({ identifier: 'susp', password: DEFAULT_PASSWORD })
        .expect(200);
      await ctx.http
        .post('/api/v1/auth/login')
        .send({ identifier: 'banned', password: DEFAULT_PASSWORD })
        .expect(200);
    });
  });

  describe('full journey', () => {
    it('register → verify → login → rotate → reuse detection → logout → logout-all', async () => {
      // register
      const registered = await register().expect(201);
      const first: Tokens = registered.body.tokens;
      expect(
        (await auth(ctx.http.get('/api/v1/me'), first.accessToken).expect(200)).body.emailVerified,
      ).toBe(false);

      // verify e-mail (single use)
      const verifyToken = await mailToken(ctx, 'verify-email', 'ada@example.com');
      await ctx.http.post('/api/v1/auth/verify-email').send({ token: verifyToken }).expect(204);
      expect(
        (await auth(ctx.http.get('/api/v1/me'), first.accessToken).expect(200)).body.emailVerified,
      ).toBe(true);
      const reused = await ctx.http
        .post('/api/v1/auth/verify-email')
        .send({ token: verifyToken })
        .expect(400);
      expect(reused.body.code).toBe(ErrorCode.TOKEN_INVALID);

      // second device
      const second = await login(ctx, 'ada.lovelace');

      // refresh rotation
      const rotated = await refresh(first.refreshToken).expect(200);
      expect(rotated.body.refreshToken).not.toBe(first.refreshToken);
      expect(rotated.body.accessToken).toBeDefined();
      await auth(ctx.http.get('/api/v1/me'), rotated.body.accessToken).expect(200);

      // the previous token of the family is single-use: replaying it revokes the WHOLE family…
      const replay = await refresh(first.refreshToken).expect(401);
      expect(replay.body.code).toBe(ErrorCode.REFRESH_TOKEN_REUSED);
      await refresh(rotated.body.refreshToken).expect(401);
      // …including its access tokens
      await auth(ctx.http.get('/api/v1/me'), rotated.body.accessToken).expect(401);
      // …but not other sessions
      await auth(ctx.http.get('/api/v1/me'), second.accessToken).expect(200);
      expect(
        await ctx.prisma.auditLog.count({ where: { action: 'auth.refresh_token_reuse' } }),
      ).toBe(1);

      // logout revokes this session only
      const third = await login(ctx, 'ada.lovelace');
      await auth(ctx.http.post('/api/v1/auth/logout'), third.accessToken)
        .send({ refreshToken: third.refreshToken })
        .expect(204);
      await refresh(third.refreshToken).expect(401);
      await auth(ctx.http.get('/api/v1/me'), third.accessToken).expect(401);
      await auth(ctx.http.get('/api/v1/me'), second.accessToken).expect(200);

      // logout-all
      const fourth = await login(ctx, 'ada.lovelace');
      await auth(ctx.http.post('/api/v1/auth/logout-all'), fourth.accessToken).expect(204);
      for (const tokens of [second, fourth]) {
        await auth(ctx.http.get('/api/v1/me'), tokens.accessToken).expect(401);
        await refresh(tokens.refreshToken).expect(401);
      }
    });

    it('stores refresh tokens only as SHA-256 hashes, rotated rows are linked', async () => {
      const { refreshToken } = (await register().expect(201)).body.tokens as Tokens;
      const next = (await refresh(refreshToken).expect(200)).body as Tokens;
      const rows = await ctx.prisma.refreshToken.findMany({ orderBy: { createdAt: 'asc' } });
      expect(rows).toHaveLength(2);
      expect(rows.map((r) => r.tokenHash)).toEqual([
        sha256(refreshToken),
        sha256(next.refreshToken),
      ]);
      expect(rows[0]?.replacedById).toBe(rows[1]?.id);
      expect(rows[0]?.revokedAt).not.toBeNull();
      expect(rows[1]?.revokedAt).toBeNull();
      expect(rows[0]?.familyId).toBe(rows[1]?.familyId);
      expect(rows[1]?.lastUsedAt ?? rows[0]?.lastUsedAt).not.toBeNull();
    });

    it('rejects garbage, unknown and expired refresh tokens', async () => {
      await refresh('definitely-not-a-token').expect(401);
      const { refreshToken } = (await register().expect(201)).body.tokens as Tokens;
      await ctx.prisma.refreshToken.updateMany({
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const res = await refresh(refreshToken).expect(401);
      expect(res.body.code).toBe(ErrorCode.TOKEN_EXPIRED);
      await ctx.http.post('/api/v1/auth/refresh').send({}).expect(400);
    });

    it('allows only one of two concurrent refreshes with the same token', async () => {
      const { refreshToken } = (await register().expect(201)).body.tokens as Tokens;
      const results = await Promise.all([refresh(refreshToken), refresh(refreshToken)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    });
  });

  describe('email verification resend', () => {
    it('invalidates the previous token and is a no-op for verified accounts', async () => {
      const registered = await register().expect(201);
      const access = registered.body.tokens.accessToken as string;
      const firstToken = await mailToken(ctx, 'verify-email', 'ada@example.com');
      await auth(ctx.http.post('/api/v1/auth/resend-verification'), access).expect(202);
      const secondToken = await mailToken(ctx, 'verify-email', 'ada@example.com', 2);
      expect(secondToken).not.toBe(firstToken);
      await ctx.http.post('/api/v1/auth/verify-email').send({ token: firstToken }).expect(400);
      await ctx.http.post('/api/v1/auth/verify-email').send({ token: secondToken }).expect(204);
      const mailsBefore = ctx.outbox.all().length;
      await auth(ctx.http.post('/api/v1/auth/resend-verification'), access).expect(202);
      expect(ctx.outbox.all().length).toBe(mailsBefore);
    });

    it('rejects expired tokens with TOKEN_EXPIRED', async () => {
      await register().expect(201);
      const token = await mailToken(ctx, 'verify-email', 'ada@example.com');
      await ctx.prisma.authToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      const res = await ctx.http.post('/api/v1/auth/verify-email').send({ token }).expect(400);
      expect(res.body.code).toBe(ErrorCode.TOKEN_EXPIRED);
    });

    it('stores tokens hashed with a 24 h TTL', async () => {
      await register().expect(201);
      const token = await mailToken(ctx, 'verify-email', 'ada@example.com');
      const row = await ctx.prisma.authToken.findFirstOrThrow({
        where: { type: AuthTokenType.EMAIL_VERIFICATION },
      });
      expect(row.tokenHash).toBe(sha256(token));
      const ttlHours = (row.expiresAt.getTime() - row.createdAt.getTime()) / 3_600_000;
      expect(ttlHours).toBeGreaterThan(23.9);
      expect(ttlHours).toBeLessThan(24.1);
    });
  });

  describe('password reset', () => {
    it('forgot-password answers 202 for known and unknown addresses; unknown ones get no mail', async () => {
      await createUser(ctx, { email: 'grace@example.com', username: 'grace' });
      await ctx.http
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'nobody@example.com' })
        .expect(202);
      await ctx.http
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'Grace@example.com' })
        .expect(202);
      await waitForMail(ctx, 'reset-password', 'grace@example.com');
      expect(ctx.outbox.find({ to: 'nobody@example.com' })).toHaveLength(0);
    });

    it.each([false, true])(
      'reset clears only untrusted factors (verified: %s)',
      async (emailVerified) => {
        const { user } = await createUser(ctx, { emailVerified });
        await seedLegacyFactors(ctx, user.id);
        await ctx.http.post('/api/v1/auth/forgot-password').send({ email: user.email }).expect(202);
        const token = await mailToken(ctx, 'reset-password', user.email);
        await ctx.http
          .post('/api/v1/auth/reset-password')
          .send({ token, newPassword: 'Brand-new-pass-2' })
          .expect(204);
        if (!emailVerified) return expectFactorsCleared(ctx, user.id);
        const row = await ctx.prisma.user.findUniqueOrThrow({
          where: { id: user.id },
          include: { mfa: true, mfaRecoveryCodes: true, phoneVerifications: true },
        });
        expect(row.mfaEnabled).toBe(true);
        expect(row.mfa?.secretEncrypted).toBe('legacy');
        expect(row.mfaRecoveryCodes).toHaveLength(1);
        expect(row.phoneEncrypted).toBe('legacy');
        expect(row.phoneVerifications).toHaveLength(1);
      },
    );

    it('resets the password once, revokes every session and verifies the e-mail', async () => {
      const { user } = await createUser(ctx, {
        email: 'grace@example.com',
        username: 'grace',
        emailVerified: false,
      });
      const session = await login(ctx, 'grace');
      await ctx.http
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'grace@example.com' })
        .expect(202);
      const token = await mailToken(ctx, 'reset-password', 'grace@example.com');

      const weak = await ctx.http
        .post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'short' })
        .expect(400);
      expect(weak.body.code).toBe(ErrorCode.WEAK_PASSWORD);
      // a weak attempt must not burn the token
      await ctx.http
        .post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'Brand-new-pass-2' })
        .expect(204);
      const again = await ctx.http
        .post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'Another-pass-3' })
        .expect(400);
      expect(again.body.code).toBe(ErrorCode.TOKEN_INVALID);

      await auth(ctx.http.get('/api/v1/me'), session.accessToken).expect(401);
      await refresh(session.refreshToken).expect(401);
      await ctx.http
        .post('/api/v1/auth/login')
        .send({ identifier: 'grace', password: DEFAULT_PASSWORD })
        .expect(401);
      await login(ctx, 'grace', 'Brand-new-pass-2');
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(row.emailVerifiedAt).not.toBeNull();
      expect(await ctx.prisma.auditLog.count({ where: { action: 'auth.password_reset' } })).toBe(1);
    });

    it('a newer reset token invalidates the older one; expired tokens fail with TOKEN_EXPIRED', async () => {
      await createUser(ctx, { email: 'grace@example.com', username: 'grace' });
      await ctx.http
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'grace@example.com' })
        .expect(202);
      const oldToken = await mailToken(ctx, 'reset-password', 'grace@example.com');
      // the per-account cooldown suppresses a second mail; age the first token past it
      await ctx.prisma.authToken.updateMany({
        data: { createdAt: new Date(Date.now() - 3_600_000) },
      });
      await ctx.http
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'grace@example.com' })
        .expect(202);
      const newToken = await mailToken(ctx, 'reset-password', 'grace@example.com', 2);
      expect(newToken).not.toBe(oldToken);
      await ctx.http
        .post('/api/v1/auth/reset-password')
        .send({ token: oldToken, newPassword: 'Brand-new-pass-2' })
        .expect(400);
      await ctx.prisma.authToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      const res = await ctx.http
        .post('/api/v1/auth/reset-password')
        .send({ token: newToken, newPassword: 'Brand-new-pass-2' })
        .expect(400);
      expect(res.body.code).toBe(ErrorCode.TOKEN_EXPIRED);
    });

    it('does not send a second reset mail inside the cooldown (anti mail-bombing)', async () => {
      await createUser(ctx, { email: 'grace@example.com', username: 'grace' });
      await ctx.http
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'grace@example.com' })
        .expect(202);
      await waitForMail(ctx, 'reset-password', 'grace@example.com');
      await ctx.http
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'grace@example.com' })
        .expect(202);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(ctx.outbox.find({ to: 'grace@example.com', template: 'reset-password' })).toHaveLength(
        1,
      );
    });

    it('is localised by the account language', async () => {
      const { user } = await createUser(ctx, { email: 'ali@example.com', username: 'ali' });
      await ctx.prisma.userSettings.update({
        where: { userId: user.id },
        data: { language: 'ar' },
      });
      await ctx.http
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'ali@example.com' })
        .expect(202);
      const mail = await waitForMail(ctx, 'reset-password', 'ali@example.com');
      expect(mail.meta.locale).toBe('ar');
      expect(mail.html).toContain('dir="rtl"');
    });
  });

  describe('change password and sessions', () => {
    it('changes the password, keeps the current session and revokes the others', async () => {
      const { user, password } = await createUser(ctx, { username: 'grace' });
      const current = await login(ctx, 'grace');
      const other = await login(ctx, 'grace');

      const wrong = await auth(ctx.http.post('/api/v1/auth/change-password'), current.accessToken)
        .send({ currentPassword: 'Wrong-password-1', newPassword: 'Brand-new-pass-2' })
        .expect(403);
      expect(wrong.body.code).toBe(ErrorCode.INVALID_CREDENTIALS);
      const same = await auth(ctx.http.post('/api/v1/auth/change-password'), current.accessToken)
        .send({ currentPassword: password, newPassword: password })
        .expect(400);
      expect(same.body.code).toBe(ErrorCode.WEAK_PASSWORD);

      await auth(ctx.http.post('/api/v1/auth/change-password'), current.accessToken)
        .send({ currentPassword: password, newPassword: 'Brand-new-pass-2' })
        .expect(204);

      await auth(ctx.http.get('/api/v1/me'), current.accessToken).expect(200);
      await auth(ctx.http.get('/api/v1/me'), other.accessToken).expect(401);
      await refresh(other.refreshToken).expect(401);
      await refresh(current.refreshToken).expect(200);
      await login(ctx, 'grace', 'Brand-new-pass-2');
      expect(
        await ctx.prisma.auditLog.count({
          where: { action: 'auth.password_changed', actorId: user.id },
        }),
      ).toBe(1);
    });

    it('lists sessions with isCurrent and revokes a chosen one', async () => {
      await createUser(ctx, { username: 'grace' });
      const a = await login(ctx, 'grace');
      const b = await login(ctx, 'grace');
      const list = await auth(ctx.http.get('/api/v1/auth/sessions'), a.accessToken).expect(200);
      expect(list.body).toHaveLength(2);
      expect(list.body.filter((s: { isCurrent: boolean }) => s.isCurrent)).toHaveLength(1);
      expect(list.body[0]).not.toHaveProperty('tokenHash');
      const target = list.body.find((s: { isCurrent: boolean }) => !s.isCurrent) as { id: string };

      await auth(ctx.http.delete(`/api/v1/auth/sessions/${target.id}`), a.accessToken).expect(204);
      await auth(ctx.http.get('/api/v1/me'), b.accessToken).expect(401);
      await auth(ctx.http.get('/api/v1/me'), a.accessToken).expect(200);
      // revoking an already revoked session is idempotent
      await auth(ctx.http.delete(`/api/v1/auth/sessions/${target.id}`), a.accessToken).expect(204);
      await auth(
        ctx.http.delete('/api/v1/auth/sessions/00000000-0000-4000-8000-000000000000'),
        a.accessToken,
      ).expect(404);
      await auth(ctx.http.delete('/api/v1/auth/sessions/not-a-uuid'), a.accessToken).expect(400);
    });

    it('cannot revoke another user’s session', async () => {
      await createUser(ctx, { username: 'grace' });
      await createUser(ctx, { username: 'linus' });
      const grace = await login(ctx, 'grace');
      const linus = await login(ctx, 'linus');
      const sessions = await auth(ctx.http.get('/api/v1/auth/sessions'), linus.accessToken).expect(
        200,
      );
      await auth(
        ctx.http.delete(`/api/v1/auth/sessions/${sessions.body[0].id}`),
        grace.accessToken,
      ).expect(404);
      await auth(ctx.http.get('/api/v1/me'), linus.accessToken).expect(200);
    });
  });

  describe('GET /auth/username-available', () => {
    it('reports availability, taken, reserved and invalid names', async () => {
      await createUser(ctx, { username: 'grace' });
      const check = (username: string) =>
        ctx.http.get('/api/v1/auth/username-available').query({ username });
      expect((await check('fresh.name').expect(200)).body).toEqual({ available: true });
      expect((await check('GRACE').expect(200)).body.available).toBe(false);
      expect((await check('admin').expect(200)).body.available).toBe(false);
      expect((await check('a').expect(200)).body.available).toBe(false);
      await ctx.http.get('/api/v1/auth/username-available').expect(400);
    });
  });

  describe('pending deletion', () => {
    it('logging in to an account that is scheduled for deletion cancels the deletion and mails a notice', async () => {
      const { user } = await createUser(ctx, {
        username: 'grace',
        email: 'grace@example.com',
        status: 'PENDING_DELETION',
        deletionScheduledAt: new Date(Date.now() + 5 * 86_400_000),
      });
      const res = await ctx.http
        .post('/api/v1/auth/login')
        .send({ identifier: 'grace', password: DEFAULT_PASSWORD })
        .expect(200);
      expect(res.body.user.status).toBe('ACTIVE');
      expect(res.body.user.deletionScheduledAt).toBeNull();
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(row).toMatchObject({
        status: 'ACTIVE',
        deletionScheduledAt: null,
        deletionRequestedAt: null,
      });
      await waitForMail(ctx, 'account-deletion-cancelled', 'grace@example.com');
      await auth(ctx.http.get('/api/v1/me'), res.body.tokens.accessToken).expect(200);
    });
  });

  describe('audit log', () => {
    it('records login success/failure without secrets', async () => {
      const { user, password } = await createUser(ctx, { username: 'grace' });
      await ctx.http
        .post('/api/v1/auth/login')
        .send({ identifier: 'grace', password: 'Wrong-password-1' })
        .expect(401);
      await login(ctx, 'grace', password);
      const rows = await ctx.prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' } });
      expect(rows.map((r) => r.action)).toEqual(
        expect.arrayContaining(['auth.login_failed', 'auth.login']),
      );
      expect(rows.find((r) => r.action === 'auth.login')?.actorId).toBe(user.id);
      const serialised = JSON.stringify(rows);
      expect(serialised).not.toContain(password);
      expect(serialised).not.toContain('Wrong-password-1');
      expect(serialised).not.toContain('argon2');
    });
  });
});
