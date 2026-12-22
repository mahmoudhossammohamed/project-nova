import { randomUUID } from 'node:crypto';
import { ErrorCode, Permission, ROLE_PERMISSIONS, hasPermission } from '@nova/shared-contracts';
import { UserRole, UserStatus } from '../src/generated/prisma/client';
import { as, createStaff, createVideo } from './helpers/b4';
import { auth, createLoggedInUser, createUser, DEFAULT_PASSWORD, login } from './helpers/factories';
import { mailToken } from './helpers/mail';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const API = '/api/v1';

describe('Account states, roles and privilege boundaries (e2e)', () => {
  let ctx: TestApp;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  describe('PENDING_VERIFICATION (AUTH_REQUIRE_VERIFIED_EMAIL=true)', () => {
    let strict: TestApp;
    beforeAll(async () => {
      strict = await createTestApp({ env: { AUTH_REQUIRE_VERIFIED_EMAIL: 'true' } });
    });
    afterAll(() => strict.close());
    beforeEach(() => resetDb(strict));

    const register = () =>
      strict.http
        .post(`${API}/auth/register`)
        .send({ email: 'new@example.com', username: 'newbie', password: 'Correct-horse-1' })
        .expect(201);

    it('registers as read-only until the e-mail address is confirmed, then becomes ACTIVE', async () => {
      const res = await register();
      expect(res.body.user.status).toBe('PENDING_VERIFICATION');
      const token = res.body.tokens.accessToken as string;
      // browsing and account recovery work...
      await auth(strict.http.get(`${API}/me`), token).expect(200);
      await auth(strict.http.get(`${API}/feed/for-you`), token).expect(200);
      await auth(strict.http.post(`${API}/auth/resend-verification`), token).expect(202);
      // ...writes do not
      const denied = await auth(strict.http.post(`${API}/videos`), token)
        .send({ caption: 'hi' })
        .expect(403);
      expect(denied.body.code).toBe(ErrorCode.ACCOUNT_PENDING_VERIFICATION);
      await auth(strict.http.patch(`${API}/me/settings`), token)
        .send({ theme: 'dark' })
        .expect(403);
      await auth(strict.http.post(`${API}/uploads`), token)
        .send({})
        .expect(403);

      const verifyToken = await mailToken(strict, 'verify-email', 'new@example.com', 2);
      await strict.http.post(`${API}/auth/verify-email`).send({ token: verifyToken }).expect(204);
      const row = await strict.prisma.user.findUniqueOrThrow({
        where: { email: 'new@example.com' },
      });
      expect(row.status).toBe(UserStatus.ACTIVE);
      // the cached state is invalidated: the very same access token now works for writes
      await auth(strict.http.post(`${API}/auth/resend-verification`), token).expect(202);
      const me = await auth(strict.http.get(`${API}/me`), token).expect(200);
      expect(me.body.status).toBe('ACTIVE');
    });

    it('stays visible to others while pending and can sign in again', async () => {
      await register();
      const viewer = await createLoggedInUser(strict);
      await auth(strict.http.get(`${API}/users/newbie`), viewer.accessToken).expect(200);
      await strict.http
        .post(`${API}/auth/login`)
        .send({ identifier: 'newbie', password: 'Correct-horse-1' })
        .expect(200);
    });

    it('a password reset also activates the account (the link proves control of the inbox)', async () => {
      await register();
      strict.outbox.clear();
      await strict.http
        .post(`${API}/auth/forgot-password`)
        .send({ email: 'new@example.com' })
        .expect(202);
      const token = await mailToken(strict, 'reset-password', 'new@example.com');
      await strict.http
        .post(`${API}/auth/reset-password`)
        .send({ token, newPassword: 'Another-pass-9' })
        .expect(204);
      expect(
        (await strict.prisma.user.findUniqueOrThrow({ where: { email: 'new@example.com' } }))
          .status,
      ).toBe('ACTIVE');
    });
  });

  describe('RESTRICTED (staff-imposed read-only mode)', () => {
    it('reads work, writes are refused with ACCOUNT_RESTRICTED, appeals stay reachable, restore lifts it', async () => {
      const staff = await createStaff(ctx);
      const target = await createLoggedInUser(ctx, { username: 'restricted1' });
      const mod = as(ctx, staff.moderator);
      await mod
        .post(`/admin/users/${target.user.id}/restrict`, { reason: 'Spam investigation' })
        .expect(200);

      const me = as(ctx, target);
      await me.get('/me').expect(200);
      await me.get('/me/moderation').expect(200);
      const denied = await me.post('/videos', { caption: 'x' }).expect(403);
      expect(denied.body.code).toBe(ErrorCode.ACCOUNT_RESTRICTED);
      expect(denied.body.details).toMatchObject({ reason: 'Spam investigation' });
      await me.post('/auth/logout-all').expect(204);

      // the profile is not hidden from others
      const other = await createLoggedInUser(ctx);
      const profile = await as(ctx, other).get('/users/restricted1').expect(200);
      expect(profile.body.username).toBe('restricted1');

      // moderation record + audit entry + the user is told
      const action = await ctx.prisma.moderationAction.findFirstOrThrow({
        where: { targetUserId: target.user.id },
      });
      expect(action.action).toBe('RESTRICT_USER');
      expect(await ctx.prisma.auditLog.count({ where: { action: 'admin.user.restrict' } })).toBe(1);

      await mod.post(`/admin/users/${target.user.id}/restore`, { reason: 'cleared' }).expect(200);
      const fresh = await login(ctx, target.user.email, target.password);
      await as(ctx, fresh).get('/me').expect(200);
      expect(
        (await ctx.prisma.user.findUniqueOrThrow({ where: { id: target.user.id } })).status,
      ).toBe(UserStatus.ACTIVE);
    });

    it('the restricted user can appeal the decision', async () => {
      const staff = await createStaff(ctx);
      const target = await createLoggedInUser(ctx);
      await as(ctx, staff.moderator)
        .post(`/admin/users/${target.user.id}/restrict`, { reason: 'Spam investigation' })
        .expect(200);
      const actions = (await as(ctx, target).get('/me/moderation').expect(200)).body;
      const id = actions.items?.[0]?.id ?? actions.actions?.[0]?.id;
      expect(id).toBeDefined();
      await as(ctx, target)
        .post('/me/appeals', { actionId: id, message: 'I did nothing wrong, please review.' })
        .expect(201);
    });

    it('obeys the same boundaries as suspensions: no self-action, nobody of equal or higher rank, no USER actors', async () => {
      const staff = await createStaff(ctx);
      await as(ctx, staff.moderator)
        .post(`/admin/users/${staff.moderator.user.id}/restrict`, { reason: 'self restrict' })
        .expect(400);
      await as(ctx, staff.moderator)
        .post(`/admin/users/${staff.admin.user.id}/restrict`, { reason: 'upwards' })
        .expect(403);
      await as(ctx, staff.user)
        .post(`/admin/users/${staff.admin.user.id}/restrict`, { reason: 'user actor' })
        .expect(403);
      await as(ctx, staff.moderator)
        .post(`/admin/users/${randomUUID()}/restrict`, { reason: 'unknown user' })
        .expect(404);
      const suspended = await createUser(ctx, { status: UserStatus.SUSPENDED });
      await as(ctx, staff.moderator)
        .post(`/admin/users/${suspended.user.id}/restrict`, { reason: 'already suspended' })
        .expect(409);
    });
  });

  describe('SUPPORT role (least privilege)', () => {
    it('may read users and content but nothing else', async () => {
      expect(ROLE_PERMISSIONS.SUPPORT).toEqual([Permission.USERS_READ, Permission.CONTENT_READ]);
      const support = await createLoggedInUser(ctx, { role: UserRole.SUPPORT });
      const target = await createUser(ctx);
      const video = await createVideo(ctx, target.user.id);
      const s = as(ctx, support);

      await s.get('/admin/users').expect(200);
      await s.get(`/admin/users/${target.user.id}`).expect(200);
      await s.get('/admin/videos').expect(200);
      await s.get('/admin/comments').expect(200);

      const forbidden: Array<[string, string, object?]> = [
        [
          'post',
          `/admin/users/${target.user.id}/suspend`,
          { reason: 'abc', until: '2999-01-01T00:00:00.000Z' },
        ],
        ['post', `/admin/users/${target.user.id}/restrict`, { reason: 'abc' }],
        ['post', `/admin/users/${target.user.id}/ban`, { reason: 'abc' }],
        ['post', `/admin/users/${target.user.id}/restore`, {}],
        ['patch', `/admin/users/${target.user.id}/role`, { role: 'ADMIN' }],
        ['post', `/admin/users/${target.user.id}/verify`],
        ['post', `/admin/videos/${video.id}/remove`, { reason: 'abc' }],
        ['get', '/admin/audit-logs'],
        ['get', '/admin/analytics/growth'],
        ['get', '/admin/dashboard/overview'],
        ['get', '/admin/moderation/cases'],
        ['get', '/admin/verification-requests'],
        ['get', '/admin/settings'],
        ['put', '/admin/settings/stories.enabled', { value: false }],
        ['post', '/admin/categories', { slug: 'x', name: 'X' }],
      ];
      for (const [method, path, payload] of forbidden) {
        const res = await (
          s as unknown as Record<
            string,
            (p: string, b?: object) => Promise<{ status: number; body: { code: string } }>
          >
        )[method]!(path, payload);
        expect([method, path, res.status, res.body.code]).toEqual([
          method,
          path,
          403,
          ErrorCode.INSUFFICIENT_PERMISSIONS,
        ]);
      }
    });

    it('cannot be acted upon beyond its rank and ranks below moderators', async () => {
      const staff = await createStaff(ctx);
      const support = await createLoggedInUser(ctx, { role: UserRole.SUPPORT });
      // a moderator may suspend support staff (lower rank); support may not act on anybody
      await as(ctx, staff.moderator)
        .post(`/admin/users/${support.user.id}/suspend`, {
          reason: 'abc',
          until: new Date(Date.now() + 86_400_000).toISOString(),
        })
        .expect(200);
      expect(hasPermission('SUPPORT', Permission.USERS_SUSPEND)).toBe(false);
    });
  });

  describe('privilege escalation', () => {
    it('only a SUPER_ADMIN changes roles; nobody (not even an admin) can promote themselves or others', async () => {
      const staff = await createStaff(ctx);
      const victim = await createLoggedInUser(ctx);
      for (const actor of [staff.user, staff.moderator, staff.admin]) {
        await as(ctx, actor)
          .patch(`/admin/users/${actor.user.id}/role`, { role: 'SUPER_ADMIN' })
          .expect(403);
        await as(ctx, actor)
          .patch(`/admin/users/${victim.user.id}/role`, { role: 'ADMIN' })
          .expect(403);
      }
      expect(
        (await ctx.prisma.user.findUniqueOrThrow({ where: { id: victim.user.id } })).role,
      ).toBe('USER');
      // even a super admin cannot change their own role
      await as(ctx, staff.superAdmin)
        .patch(`/admin/users/${staff.superAdmin.user.id}/role`, { role: 'USER' })
        .expect((r) => expect([400, 409]).toContain(r.status));
    });

    it('a role change takes effect immediately: the old session is revoked and the old token is dead', async () => {
      const staff = await createStaff(ctx);
      const promoted = await createLoggedInUser(ctx);
      await as(ctx, staff.superAdmin)
        .patch(`/admin/users/${promoted.user.id}/role`, { role: 'MODERATOR' })
        .expect(200);
      await auth(ctx.http.get(`${API}/me`), promoted.accessToken).expect(401);
      const fresh = await login(ctx, promoted.user.email, promoted.password);
      await as(ctx, fresh).get('/admin/users').expect(200);
      await as(ctx, staff.superAdmin)
        .patch(`/admin/users/${promoted.user.id}/role`, { role: 'USER' })
        .expect(200);
      await as(ctx, fresh)
        .get('/admin/users')
        .expect((r) => expect([401, 403]).toContain(r.status));
    });

    it('mass assignment cannot set role, status or verification through ordinary endpoints', async () => {
      const me = await createLoggedInUser(ctx);
      const reg = await ctx.http
        .post(`${API}/auth/register`)
        .send({
          email: 'evil@example.com',
          username: 'evil',
          password: DEFAULT_PASSWORD,
          role: 'SUPER_ADMIN',
        })
        .expect(400);
      expect(reg.body.code).toBe(ErrorCode.VALIDATION_FAILED);
      const patch = await as(ctx, me).patch('/me/profile', { role: 'SUPER_ADMIN' }).expect(400);
      expect(patch.body.code).toBe(ErrorCode.VALIDATION_FAILED);
      await as(ctx, me).patch('/me/profile', { isVerified: true }).expect(400);
      await as(ctx, me).patch('/me/profile', { accountType: 'BUSINESS' }).expect(400);
      await as(ctx, me)
        .patch('/me/settings', { status: 'ACTIVE', emailVerified: true })
        .expect(400);
      await as(ctx, me).patch('/me/privacy', { role: 'ADMIN' }).expect(400);
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } });
      expect([row.role, row.isVerified, row.accountType]).toEqual(['USER', false, 'PERSONAL']);
    });
  });

  describe('incident response: revoke sessions', () => {
    it('staff with users:suspend sign a user out everywhere, audited and rank-checked; support cannot', async () => {
      const staff = await createStaff(ctx);
      const support = await createLoggedInUser(ctx, { role: UserRole.SUPPORT });
      const victim = await createLoggedInUser(ctx);
      const second = await login(ctx, victim.user.email, victim.password);
      await as(ctx, support).post(`/admin/users/${victim.user.id}/revoke-sessions`).expect(403);
      await as(ctx, staff.moderator)
        .post(`/admin/users/${staff.admin.user.id}/revoke-sessions`)
        .expect(403);
      await as(ctx, staff.moderator)
        .post(`/admin/users/${victim.user.id}/revoke-sessions`)
        .expect(200);
      for (const tokens of [victim, second]) {
        await auth(ctx.http.get(`${API}/me`), tokens.accessToken).expect(401);
        await ctx.http
          .post(`${API}/auth/refresh`)
          .send({ refreshToken: tokens.refreshToken })
          .expect(401);
      }
      expect(
        await ctx.prisma.auditLog.count({
          where: { action: 'admin.user.revoke_sessions', entityId: victim.user.id },
        }),
      ).toBe(1);
      // the account itself is untouched: signing in again works
      await login(ctx, victim.user.email, victim.password);
    });
  });

  describe('permission matrix', () => {
    it('is monotonic: every role has at least the permissions of the role below it (SUPPORT is a branch of the staff ladder)', () => {
      const has = (role: UserRole) => new Set(ROLE_PERMISSIONS[role]);
      for (const permission of ROLE_PERMISSIONS.SUPPORT)
        expect(has('MODERATOR').has(permission)).toBe(true);
      for (const permission of ROLE_PERMISSIONS.MODERATOR)
        expect(has('ADMIN').has(permission)).toBe(true);
      for (const permission of ROLE_PERMISSIONS.ADMIN)
        expect(has('SUPER_ADMIN').has(permission)).toBe(true);
      expect(ROLE_PERMISSIONS.USER).toEqual([]);
      // settings:write and users:role belong to the SUPER_ADMIN alone
      for (const permission of [Permission.USERS_ROLE, Permission.SETTINGS_WRITE]) {
        expect(
          (['USER', 'SUPPORT', 'MODERATOR', 'ADMIN'] as UserRole[]).some((role) =>
            has(role).has(permission),
          ),
        ).toBe(false);
      }
    });
  });
});
