import { ErrorCode } from '@nova/shared-contracts';
import { UserRole, UserStatus } from '../src/generated/prisma/client';
import { AppSettingsService } from '../src/common/settings';
import { auth, createLoggedInUser, createUser, login } from './helpers/factories';
import { ProbeController } from './helpers/probe.controller';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

describe('global guards and restricted accounts', () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp({ controllers: [ProbeController] });
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
  });

  const probe = (path: string, token?: string) => {
    const req = ctx.http.get(`/api/v1/probe/${path}`);
    return token ? auth(req, token) : req;
  };

  describe('authentication', () => {
    it('401s without, with malformed and with tampered tokens; optional routes stay open', async () => {
      const user = await createLoggedInUser(ctx);
      await probe('authenticated').expect(401);
      await probe('authenticated', 'garbage').expect(401);
      await ctx.http
        .get('/api/v1/probe/authenticated')
        .set('Authorization', `Basic ${user.accessToken}`)
        .expect(401);
      const [header, payload, signature] = user.accessToken.split('.');
      const forged = `${header}.${Buffer.from(JSON.stringify({ sub: user.user.id, sid: 'x', role: 'SUPER_ADMIN', exp: 9_999_999_999 })).toString('base64url')}.${signature}`;
      expect(payload).toBeDefined();
      await probe('authenticated', forged).expect(401);
      expect((await probe('authenticated', user.accessToken).expect(200)).body.id).toBe(
        user.user.id,
      );

      expect((await probe('optional').expect(200)).body.id).toBeNull();
      expect((await probe('optional', user.accessToken).expect(200)).body.id).toBe(user.user.id);
      // a bad token on an optional route is still rejected rather than silently downgraded
      await probe('optional', 'garbage').expect(401);
    });

    it('rejects tokens of users that no longer exist or were deleted', async () => {
      const user = await createLoggedInUser(ctx);
      await ctx.prisma.user.update({
        where: { id: user.user.id },
        data: { status: UserStatus.DELETED },
      });
      await ctx.accountState.invalidate(user.user.id);
      await probe('authenticated', user.accessToken).expect(401);
      await probe('restricted-ok', user.accessToken).expect(401);
    });
  });

  describe('restricted accounts', () => {
    it('SUSPENDED users reach only @AllowRestricted routes and get the suspension details', async () => {
      const until = new Date(Date.now() + 3_600_000);
      const user = await createLoggedInUser(ctx);
      await ctx.prisma.user.update({
        where: { id: user.user.id },
        data: { status: UserStatus.SUSPENDED, suspendedUntil: until, statusReason: 'spam' },
      });
      await ctx.accountState.invalidate(user.user.id);

      const blocked = await probe('authenticated', user.accessToken).expect(403);
      expect(blocked.body.code).toBe(ErrorCode.ACCOUNT_SUSPENDED);
      expect(new Date(blocked.body.details.suspendedUntil).getTime()).toBe(until.getTime());
      expect(blocked.body.details.reason).toBe('spam');
      await auth(ctx.http.patch('/api/v1/me/profile'), user.accessToken)
        .send({ bio: 'x' })
        .expect(403);
      await auth(ctx.http.get('/api/v1/me/settings'), user.accessToken).expect(403);

      expect((await probe('restricted-ok', user.accessToken).expect(200)).body.status).toBe(
        'SUSPENDED',
      );
      const me = await auth(ctx.http.get('/api/v1/me'), user.accessToken).expect(200);
      expect(me.body.status).toBe('SUSPENDED');
      await auth(ctx.http.post('/api/v1/auth/logout'), user.accessToken).send({}).expect(204);
    });

    it('lifts an expired suspension automatically (also past a warm cache)', async () => {
      const user = await createLoggedInUser(ctx);
      await ctx.prisma.user.update({
        where: { id: user.user.id },
        data: {
          status: UserStatus.SUSPENDED,
          suspendedUntil: new Date(Date.now() + 3_600_000),
          statusReason: 'spam',
        },
      });
      await ctx.accountState.invalidate(user.user.id);
      await probe('authenticated', user.accessToken).expect(403); // warms the cache

      await ctx.prisma.user.update({
        where: { id: user.user.id },
        data: { suspendedUntil: new Date(Date.now() - 1000) },
      });
      await ctx.accountState.invalidate(user.user.id);
      await probe('authenticated', user.accessToken).expect(200);
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });
      expect(row).toMatchObject({ status: 'ACTIVE', suspendedUntil: null, statusReason: null });

      // the cached snapshot itself expiring is detected without any invalidation
      await ctx.prisma.user.update({
        where: { id: user.user.id },
        data: { status: UserStatus.SUSPENDED, suspendedUntil: new Date(Date.now() + 400) },
      });
      await ctx.accountState.invalidate(user.user.id);
      await probe('authenticated', user.accessToken).expect(403);
      await new Promise((resolve) => setTimeout(resolve, 600));
      await probe('authenticated', user.accessToken).expect(200);
    });

    it('permanent suspensions (no end date) stay in force', async () => {
      const user = await createLoggedInUser(ctx);
      await ctx.prisma.user.update({
        where: { id: user.user.id },
        data: { status: UserStatus.SUSPENDED, suspendedUntil: null },
      });
      await ctx.accountState.invalidate(user.user.id);
      await probe('authenticated', user.accessToken).expect(403);
    });

    it('BANNED users can only reach @AllowRestricted routes', async () => {
      const user = await createLoggedInUser(ctx);
      await ctx.prisma.user.update({
        where: { id: user.user.id },
        data: { status: UserStatus.BANNED, statusReason: 'abuse' },
      });
      await ctx.accountState.invalidate(user.user.id);
      const blocked = await probe('authenticated', user.accessToken).expect(403);
      expect(blocked.body.code).toBe(ErrorCode.ACCOUNT_BANNED);
      await probe('restricted-ok', user.accessToken).expect(200);
      await auth(ctx.http.get('/api/v1/me'), user.accessToken).expect(200);
      // still allowed to authenticate (to see the reason / log out) but cannot rotate into more access
      await login(ctx, user.user.email);
    });

    it('PENDING_DELETION users are restricted with ACCOUNT_PENDING_DELETION', async () => {
      const user = await createLoggedInUser(ctx);
      await ctx.prisma.user.update({
        where: { id: user.user.id },
        data: {
          status: UserStatus.PENDING_DELETION,
          deletionScheduledAt: new Date(Date.now() + 86_400_000),
        },
      });
      await ctx.accountState.invalidate(user.user.id);
      const blocked = await probe('authenticated', user.accessToken).expect(403);
      expect(blocked.body.code).toBe(ErrorCode.ACCOUNT_PENDING_DELETION);
      expect(blocked.body.details.deletionScheduledAt).toBeDefined();
      await probe('restricted-ok', user.accessToken).expect(200);
    });

    it('status changes take effect immediately after invalidation (ban, then reinstatement)', async () => {
      const user = await createLoggedInUser(ctx);
      await probe('authenticated', user.accessToken).expect(200);
      await ctx.prisma.user.update({
        where: { id: user.user.id },
        data: { status: UserStatus.BANNED },
      });
      await ctx.accountState.invalidate(user.user.id);
      await probe('authenticated', user.accessToken).expect(403);
      await ctx.prisma.user.update({
        where: { id: user.user.id },
        data: { status: UserStatus.ACTIVE },
      });
      await ctx.accountState.invalidate(user.user.id);
      await probe('authenticated', user.accessToken).expect(200);
    });
  });

  describe('@RequirePermissions', () => {
    it.each([
      [UserRole.USER, 403, 403],
      [UserRole.MODERATOR, 403, 403],
      [UserRole.ADMIN, 200, 403],
      [UserRole.SUPER_ADMIN, 200, 200],
    ])('%s → ban %i / role %i', async (role, ban, roleStatus) => {
      const user = await createLoggedInUser(ctx, { role });
      const denied =
        ban === 403 ? await probe('ban-permission', user.accessToken).expect(403) : null;
      if (denied) expect(denied.body.code).toBe(ErrorCode.INSUFFICIENT_PERMISSIONS);
      else await probe('ban-permission', user.accessToken).expect(200);
      await probe('role-permission', user.accessToken).expect(roleStatus);
    });

    it('uses the CURRENT role from the database, not the role baked into the token', async () => {
      const user = await createLoggedInUser(ctx, { role: UserRole.ADMIN });
      await probe('ban-permission', user.accessToken).expect(200);
      await ctx.prisma.user.update({ where: { id: user.user.id }, data: { role: UserRole.USER } });
      await ctx.accountState.invalidate(user.user.id);
      await probe('ban-permission', user.accessToken).expect(403);
    });

    it('requires authentication first', async () => {
      await probe('ban-permission').expect(401);
    });
  });

  describe('@RequireFeature', () => {
    it('answers 404 FEATURE_DISABLED while the flag is off and works again when it is on', async () => {
      const user = await createLoggedInUser(ctx);
      const settings = ctx.get<AppSettingsService>(AppSettingsService);
      await settings.set('stories.enabled', false, null);
      const off = await probe('stories-feature', user.accessToken).expect(404);
      expect(off.body.code).toBe(ErrorCode.FEATURE_DISABLED);
      await settings.set('stories.enabled', true, null);
      await probe('stories-feature', user.accessToken).expect(200);
    });
  });

  it('other users are unaffected by one user’s restriction', async () => {
    const banned = await createLoggedInUser(ctx, { status: UserStatus.BANNED });
    const fine = await createUser(ctx);
    const tokens = await login(ctx, fine.user.email);
    await probe('authenticated', banned.accessToken).expect(403);
    await probe('authenticated', tokens.accessToken).expect(200);
  });
});
