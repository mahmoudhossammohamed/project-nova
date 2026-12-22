import { ErrorCode } from '@nova/shared-contracts';
import { UserRole, UserStatus } from '../src/generated/prisma/client';
import { createUser, login } from './helpers/factories';
import { as, createStaff, createVideo, createComment } from './helpers/b4';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const ID = '018f0000-0000-7000-8000-000000000001';

/** Minimal role that may call the route (`403` below, anything else at or above). */
const ROUTES: Array<[string, string, UserRole, object?]> = [
  ['GET', '/admin/dashboard/overview', UserRole.MODERATOR],
  ['GET', '/admin/analytics/growth', UserRole.MODERATOR],
  ['GET', '/admin/analytics/content', UserRole.MODERATOR],
  ['GET', '/admin/analytics/retention', UserRole.MODERATOR],
  ['GET', '/admin/analytics/moderation', UserRole.MODERATOR],
  ['GET', '/admin/analytics/storage', UserRole.MODERATOR],
  ['GET', '/admin/analytics/processing', UserRole.MODERATOR],
  ['GET', '/admin/users', UserRole.MODERATOR],
  ['GET', `/admin/users/${ID}`, UserRole.MODERATOR],
  ['GET', `/admin/users/${ID}/activity`, UserRole.MODERATOR],
  [
    'POST',
    `/admin/users/${ID}/suspend`,
    UserRole.MODERATOR,
    { reason: 'because', until: '2999-01-01T00:00:00.000Z' },
  ],
  ['POST', `/admin/users/${ID}/ban`, UserRole.ADMIN, { reason: 'because' }],
  ['POST', `/admin/users/${ID}/restore`, UserRole.MODERATOR, {}],
  ['PATCH', `/admin/users/${ID}/role`, UserRole.SUPER_ADMIN, { role: 'ADMIN' }],
  ['POST', `/admin/users/${ID}/verify`, UserRole.ADMIN],
  ['POST', `/admin/users/${ID}/revoke-verification`, UserRole.ADMIN],
  ['GET', '/admin/videos', UserRole.MODERATOR],
  ['GET', `/admin/videos/${ID}`, UserRole.MODERATOR],
  ['POST', `/admin/videos/${ID}/remove`, UserRole.MODERATOR, { reason: 'because' }],
  ['POST', `/admin/videos/${ID}/restore`, UserRole.MODERATOR],
  ['POST', `/admin/videos/${ID}/reprocess`, UserRole.MODERATOR],
  ['GET', '/admin/comments', UserRole.MODERATOR],
  ['POST', `/admin/comments/${ID}/remove`, UserRole.MODERATOR, {}],
  ['POST', `/admin/comments/${ID}/restore`, UserRole.MODERATOR],
  ['GET', '/admin/categories', UserRole.ADMIN],
  ['POST', '/admin/categories', UserRole.ADMIN, { slug: 'x-cat', name: 'X' }],
  ['PATCH', `/admin/categories/${ID}`, UserRole.ADMIN, { name: 'Y' }],
  ['DELETE', `/admin/categories/${ID}`, UserRole.ADMIN],
  ['GET', '/admin/hashtags', UserRole.MODERATOR],
  ['PATCH', `/admin/hashtags/${ID}`, UserRole.ADMIN, { isBlocked: true }],
  ['GET', '/admin/audit-logs', UserRole.MODERATOR],
  ['GET', '/admin/settings', UserRole.ADMIN],
  ['PUT', '/admin/settings/stories.enabled', UserRole.SUPER_ADMIN, { value: true }],
  ['GET', '/admin/verification-requests', UserRole.ADMIN],
  ['POST', `/admin/verification-requests/${ID}/approve`, UserRole.ADMIN, {}],
  ['POST', `/admin/verification-requests/${ID}/reject`, UserRole.ADMIN, { note: 'nope' }],
  ['GET', '/admin/moderation/cases', UserRole.MODERATOR],
  ['GET', `/admin/moderation/cases/${ID}`, UserRole.MODERATOR],
  ['POST', `/admin/moderation/cases/${ID}/assign`, UserRole.MODERATOR, {}],
  ['POST', `/admin/moderation/cases/${ID}/notes`, UserRole.MODERATOR, { body: 'hi' }],
  [
    'POST',
    `/admin/moderation/cases/${ID}/resolve`,
    UserRole.MODERATOR,
    { resolution: 'NO_ACTION', note: 'fine' },
  ],
  ['GET', '/admin/moderation/actions', UserRole.MODERATOR],
  ['GET', '/admin/moderation/rules', UserRole.ADMIN],
  [
    'POST',
    '/admin/moderation/rules',
    UserRole.ADMIN,
    {
      name: 'r',
      type: 'KEYWORD',
      pattern: 'x',
      appliesTo: ['CAPTION'],
      action: 'FLAG',
      severity: 1,
    },
  ],
  ['PATCH', `/admin/moderation/rules/${ID}`, UserRole.ADMIN, { severity: 2 }],
  ['DELETE', `/admin/moderation/rules/${ID}`, UserRole.ADMIN],
  ['GET', '/admin/moderation/appeals', UserRole.MODERATOR],
  [
    'POST',
    `/admin/moderation/appeals/${ID}/resolve`,
    UserRole.MODERATOR,
    { status: 'UPHELD', note: 'fine' },
  ],
];

describe('admin: permissions, moderator limits, audit, sanctions', () => {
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

  it('enforces the permission matrix on every admin route (403 below the minimum role, never 403 at/above)', async () => {
    const staff = await createStaff(ctx);
    const order = [
      UserRole.USER,
      UserRole.MODERATOR,
      UserRole.ADMIN,
      UserRole.SUPER_ADMIN,
    ] as const;
    const people = {
      USER: staff.user,
      MODERATOR: staff.moderator,
      ADMIN: staff.admin,
      SUPER_ADMIN: staff.superAdmin,
    };
    for (const [method, path, min, body] of ROUTES) {
      await ctx.http[method.toLowerCase() as 'get'](`/api/v1${path}`).send(body).expect(401);
      for (const role of order) {
        const client = as(ctx, people[role]) as unknown as Record<
          string,
          (p: string, b?: unknown) => Promise<{ status: number; body: { code?: string } }>
        >;
        const res = await client[method.toLowerCase()](path, body);
        const ranks: readonly UserRole[] = order;
        const allowed = ranks.indexOf(role) >= ranks.indexOf(min);
        if (allowed) {
          expect([method, path, role, res.status === 403 || res.status === 401]).toEqual([
            method,
            path,
            role,
            false,
          ]);
        } else {
          expect([method, path, role, res.status]).toEqual([method, path, role, 403]);
          expect(res.body.code).toBe(ErrorCode.INSUFFICIENT_PERMISSIONS);
        }
      }
    }
  });

  describe('sanctions', () => {
    it('moderator can suspend only with a future `until`; ban/indefinite need ADMIN; sessions are revoked, login still works but is restricted', async () => {
      const staff = await createStaff(ctx);
      const target = await createUser(ctx, { username: 'victim' });
      const targetLogin = await login(ctx, target.user.email, target.password);
      const mod = as(ctx, staff.moderator);

      await mod.post(`/admin/users/${target.user.id}/suspend`, { reason: 'spam wave' }).expect(403);
      await mod
        .post(`/admin/users/${target.user.id}/suspend`, {
          reason: 'spam wave',
          until: new Date(Date.now() - 1000).toISOString(),
        })
        .expect(400);
      const until = new Date(Date.now() + 3 * 86_400_000).toISOString();
      const res = await mod
        .post(`/admin/users/${target.user.id}/suspend`, { reason: 'spam wave', until })
        .expect(200);
      expect(res.body.status).toBe('SUSPENDED');
      expect(res.body.statusReason).toBe('spam wave');

      // existing refresh token revoked; access token restricted; login still allowed
      await ctx.http
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: targetLogin.refreshToken })
        .expect(401);
      const relogin = await login(ctx, target.user.email, target.password);
      await as(ctx, relogin).post('/videos', { caption: 'x' }).expect(403);
      await as(ctx, relogin).get('/me/moderation').expect(200);

      const audit = await ctx.prisma.auditLog.findFirst({
        where: { action: 'admin.user.suspend', entityId: target.user.id },
      });
      expect(audit?.actorId).toBe(staff.moderator.user.id);
      expect(audit?.actorRole).toBe('MODERATOR');
      expect(
        await ctx.prisma.moderationAction.count({
          where: { targetUserId: target.user.id, action: 'SUSPEND_USER' },
        }),
      ).toBe(1);

      await mod.post(`/admin/users/${target.user.id}/ban`, { reason: 'x y z' }).expect(403);
      await as(ctx, staff.admin)
        .post(`/admin/users/${target.user.id}/ban`, { reason: 'repeat offender' })
        .expect(200);
      expect(
        (await ctx.prisma.user.findUniqueOrThrow({ where: { id: target.user.id } })).status,
      ).toBe(UserStatus.BANNED);
      // moderators cannot lift a ban; admins can
      await mod.post(`/admin/users/${target.user.id}/restore`, {}).expect(403);
      const restored = await as(ctx, staff.admin)
        .post(`/admin/users/${target.user.id}/restore`, { reason: 'appeal ok' })
        .expect(200);
      expect(restored.body.status).toBe('ACTIVE');
      expect(
        await ctx.prisma.auditLog.count({
          where: { action: { startsWith: 'admin.user.' }, entityId: target.user.id },
        }),
      ).toBe(3);
      const after = await login(ctx, target.user.email, target.password);
      await as(ctx, after).get('/me').expect(200);
    });

    it('cannot act on self or on higher/equal roles; last SUPER_ADMIN is protected; role changes are SUPER_ADMIN-only', async () => {
      const staff = await createStaff(ctx);
      const other = await createUser(ctx, { role: UserRole.ADMIN });
      await as(ctx, staff.admin)
        .post(`/admin/users/${staff.admin.user.id}/ban`, { reason: 'self ban' })
        .expect(400);
      await as(ctx, staff.admin)
        .post(`/admin/users/${other.user.id}/ban`, { reason: 'peer ban' })
        .expect(403);
      await as(ctx, staff.admin)
        .post(`/admin/users/${staff.superAdmin.user.id}/ban`, { reason: 'higher' })
        .expect(403);
      await as(ctx, staff.moderator)
        .post(`/admin/users/${staff.admin.user.id}/suspend`, {
          reason: 'higher',
          until: new Date(Date.now() + 86_400_000).toISOString(),
        })
        .expect(403);

      const sa = as(ctx, staff.superAdmin);
      const demote = await sa
        .patch(`/admin/users/${staff.superAdmin.user.id}/role`, { role: 'ADMIN' })
        .expect(409);
      expect(demote.body.code).toBe(ErrorCode.LAST_SUPER_ADMIN);
      const promoted = await sa
        .patch(`/admin/users/${other.user.id}/role`, { role: 'MODERATOR' })
        .expect(200);
      expect(promoted.body.role).toBe('MODERATOR');
      expect(
        await ctx.prisma.refreshToken.count({ where: { userId: other.user.id, revokedAt: null } }),
      ).toBe(0);
      expect(await ctx.prisma.auditLog.count({ where: { action: 'admin.user.role' } })).toBe(1);
      // second super admin lets the first be demoted
      await sa.patch(`/admin/users/${other.user.id}/role`, { role: 'SUPER_ADMIN' }).expect(200);
      await sa
        .patch(`/admin/users/${staff.superAdmin.user.id}/role`, { role: 'ADMIN' })
        .expect(200);
    });

    it('verify / revoke set isVerified and notify', async () => {
      const staff = await createStaff(ctx);
      const target = await createUser(ctx);
      const admin = as(ctx, staff.admin);
      const v = await admin.post(`/admin/users/${target.user.id}/verify`).expect(200);
      expect(v.body.isVerified).toBe(true);
      await admin.post(`/admin/users/${target.user.id}/verify`).expect(409);
      const r = await admin.post(`/admin/users/${target.user.id}/revoke-verification`).expect(200);
      expect(r.body.isVerified).toBe(false);
      expect(
        await ctx.prisma.auditLog.count({
          where: { action: { in: ['admin.user.verify', 'admin.user.revoke_verification'] } },
        }),
      ).toBe(2);
    });
  });

  describe('users list, detail, activity', () => {
    it('filters, sorts, pages and shows counts, open reports and recent actions', async () => {
      const staff = await createStaff(ctx);
      const a = await createUser(ctx, { username: 'alice', displayName: 'Alice A' });
      const b = await createUser(ctx, { username: 'bob', status: UserStatus.SUSPENDED });
      const v = await createVideo(ctx, a.user.id, { caption: 'hello' });
      await createComment(ctx, v.id, b.user.id);
      const admin = as(ctx, staff.admin);

      const list = await admin
        .get('/admin/users?q=ali&status=ACTIVE&sort=username&order=asc&pageSize=5')
        .expect(200);
      expect(list.body.items.map((u: { username: string }) => u.username)).toEqual(['alice']);
      expect(list.body).toMatchObject({ page: 1, pageSize: 5, total: 1, totalPages: 1 });
      const suspended = await admin.get('/admin/users?status=SUSPENDED').expect(200);
      expect(suspended.body.total).toBe(1);
      const byRole = await admin.get('/admin/users?role=ADMIN').expect(200);
      expect(byRole.body.total).toBe(1);

      const detail = await admin.get(`/admin/users/${a.user.id}`).expect(200);
      expect(detail.body.counts).toMatchObject({ videos: 1, comments: 0, reportsAgainst: 0 });
      expect(detail.body.profile).toHaveProperty('bio');
      expect(detail.body.verification).toBeNull();
      await admin.get('/admin/users/018f0000-0000-7000-8000-0000000000ff').expect(404);
      await admin.get('/admin/users/not-a-uuid').expect(400);

      const activity = await admin.get(`/admin/users/${a.user.id}/activity`).expect(200);
      expect(activity.body.items.map((i: { type: string }) => i.type)).toContain('video');
      expect(activity.body.total).toBeGreaterThanOrEqual(1);
    });
  });

  describe('content', () => {
    it('removes and restores videos/comments keeping counters, signs playback URLs for private videos, audits every change', async () => {
      const staff = await createStaff(ctx);
      const author = await createUser(ctx);
      const other = await createUser(ctx);
      const video = await createVideo(ctx, author.user.id, {
        caption: 'Secret',
        hashtags: ['nova'],
      });
      await ctx.prisma.video.update({ where: { id: video.id }, data: { visibility: 'PRIVATE' } });
      const parent = await createComment(ctx, video.id, other.user.id, 'parent');
      const reply = await createComment(ctx, video.id, other.user.id, 'reply', parent.id);
      const mod = as(ctx, staff.moderator);

      const detail = await mod.get(`/admin/videos/${video.id}`).expect(200);
      expect(detail.body.playback.hlsUrl).toMatch(/^https?:\/\//);
      expect(detail.body.hashtags).toEqual(['nova']);
      const search = await mod
        .get('/admin/videos?q=%23nova&moderationStatus=ACTIVE&sort=views')
        .expect(200);
      expect(search.body.items).toHaveLength(1);

      await mod.post(`/admin/comments/${reply.id}/remove`, { reason: 'abuse' }).expect(200);
      let p = await ctx.prisma.comment.findUniqueOrThrow({ where: { id: parent.id } });
      let v = await ctx.prisma.video.findUniqueOrThrow({ where: { id: video.id } });
      expect([p.repliesCount, v.commentsCount]).toEqual([0, 1]);
      await mod.post(`/admin/comments/${reply.id}/restore`).expect(200);
      p = await ctx.prisma.comment.findUniqueOrThrow({ where: { id: parent.id } });
      v = await ctx.prisma.video.findUniqueOrThrow({ where: { id: video.id } });
      expect([p.repliesCount, v.commentsCount]).toEqual([1, 2]);

      const removed = await mod
        .post(`/admin/videos/${video.id}/remove`, { reason: 'policy' })
        .expect(200);
      expect(removed.body.moderationStatus).toBe('REMOVED');
      expect(removed.body.moderationReason).toBe('policy');
      const restoredVideo = await mod.post(`/admin/videos/${video.id}/restore`).expect(200);
      expect(restoredVideo.body.moderationStatus).toBe('ACTIVE');
      expect(
        await ctx.prisma.auditLog.count({
          where: {
            action: {
              in: [
                'admin.video.remove',
                'admin.video.restore',
                'admin.comment.remove',
                'admin.comment.restore',
              ],
            },
          },
        }),
      ).toBe(4);
      expect(
        await ctx.prisma.notification.count({ where: { userId: author.user.id } }),
      ).toBeGreaterThanOrEqual(2);
    });

    it('categories CRUD with translations; delete deactivates when used; hashtags can be blocked (ADMIN only)', async () => {
      const staff = await createStaff(ctx);
      const author = await createUser(ctx);
      const admin = as(ctx, staff.admin);
      const created = await admin
        .post('/admin/categories', {
          slug: 'music',
          name: 'Music',
          sortOrder: 2,
          translations: { ar: { name: 'موسيقى', description: 'x' } },
        })
        .expect(201);
      expect(created.body.translations.ar.name).toBe('موسيقى');
      await admin.post('/admin/categories', { slug: 'music', name: 'Dup' }).expect(409);
      await admin.post('/admin/categories', { slug: 'bad slug', name: 'Dup' }).expect(400);
      await admin
        .post('/admin/categories', {
          slug: 'ok',
          name: 'Dup',
          translations: { 'not a locale': { name: 'x' } },
        })
        .expect(400);
      const updated = await admin
        .patch(`/admin/categories/${created.body.id}`, { name: 'Tunes', isActive: false })
        .expect(200);
      expect(updated.body).toMatchObject({ name: 'Tunes', isActive: false });
      await createVideo(ctx, author.user.id, { categoryId: created.body.id, hashtags: ['beats'] });
      const del = await admin.delete(`/admin/categories/${created.body.id}`).expect(200);
      expect(del.body).toEqual({ deleted: false, deactivated: true });
      const list = await admin.get('/admin/categories?sort=videosCount&order=desc').expect(200);
      expect(list.body.items[0]).toMatchObject({ slug: 'music', videosCount: 1, isActive: false });
      const empty = await admin
        .post('/admin/categories', { slug: 'empty', name: 'Empty' })
        .expect(201);
      expect(
        (await admin.delete(`/admin/categories/${empty.body.id}`).expect(200)).body.deleted,
      ).toBe(true);

      const tag = await ctx.prisma.hashtag.findUniqueOrThrow({ where: { tag: 'beats' } });
      await as(ctx, staff.moderator)
        .patch(`/admin/hashtags/${tag.id}`, { isBlocked: true })
        .expect(403);
      const blocked = await admin
        .patch(`/admin/hashtags/${tag.id}`, { isBlocked: true })
        .expect(200);
      expect(blocked.body.isBlocked).toBe(true);
      expect(
        (await as(ctx, staff.moderator).get('/admin/hashtags?isBlocked=true').expect(200)).body
          .total,
      ).toBe(1);
      expect(
        await ctx.prisma.auditLog.count({ where: { action: { startsWith: 'admin.category.' } } }),
      ).toBe(5);
    });
  });

  describe('audit logs and settings', () => {
    it('moderators only see their own audit entries; admins can filter', async () => {
      const staff = await createStaff(ctx);
      const target = await createUser(ctx);
      await as(ctx, staff.admin).post(`/admin/users/${target.user.id}/verify`).expect(200);
      await as(ctx, staff.moderator)
        .post(`/admin/users/${target.user.id}/suspend`, {
          reason: 'why not',
          until: new Date(Date.now() + 86_400_000).toISOString(),
        })
        .expect(200);

      const own = await as(ctx, staff.moderator).get('/admin/audit-logs').expect(200);
      expect(own.body.items.length).toBeGreaterThan(0);
      expect(
        own.body.items.every(
          (i: { actor: { id: string } | null }) => i.actor?.id === staff.moderator.user.id,
        ),
      ).toBe(true);
      await as(ctx, staff.moderator)
        .get(`/admin/audit-logs?actorId=${staff.admin.user.id}`)
        .expect(403);
      const filtered = await as(ctx, staff.admin)
        .get('/admin/audit-logs?action=admin.user.verify&entityType=user')
        .expect(200);
      expect(filtered.body.total).toBe(1);
      expect(filtered.body.items[0].actorRole).toBe('ADMIN');
    });

    it('lists, validates per key, persists and audits settings; unknown keys 404', async () => {
      const staff = await createStaff(ctx);
      const sa = as(ctx, staff.superAdmin);
      const list = await as(ctx, staff.admin).get('/admin/settings').expect(200);
      const keys = list.body.map((s: { key: string }) => s.key);
      expect(keys).toEqual(
        expect.arrayContaining([
          'stories.enabled',
          'verification.enabled',
          'upload.maxVideoSeconds',
          'app.minVersion',
        ]),
      );
      await sa.put('/admin/settings/upload.maxVideoSeconds', { value: 0 }).expect(400);
      await sa.put('/admin/settings/upload.maxVideoSeconds', { value: 'abc' }).expect(400);
      await sa.put('/admin/settings/app.minVersion', { value: 'one' }).expect(400);
      await sa.put('/admin/settings/stories.enabled', { value: 'yes' }).expect(400);
      await sa.put('/admin/settings/nope.nothing', { value: 1 }).expect(404);
      const ok = await sa.put('/admin/settings/upload.maxVideoSeconds', { value: 90 }).expect(200);
      expect(ok.body).toMatchObject({ key: 'upload.maxVideoSeconds', value: 90 });
      expect(ok.body.updatedBy.id).toBe(staff.superAdmin.user.id);
      const cfg = await ctx.http.get('/api/v1/config').expect(200);
      expect(cfg.body.limits.maxVideoSeconds).toBe(90);
      expect(await ctx.prisma.auditLog.count({ where: { action: 'admin.setting.update' } })).toBe(
        1,
      );
    });
  });
});
