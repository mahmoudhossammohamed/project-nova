/**
 * Contract proof for the admin dashboard: boots the API, seeds realistic data and validates every
 * admin response with the zod schemas the dashboard itself uses (`apps/admin/src/lib/api/schemas.ts`).
 * Run on its own with `npm run verify:admin-contract`.
 */
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import * as S from '../../../apps/admin/src/lib/api/schemas';
import { createLoggedInUser, login } from './helpers/factories';
import { as, createComment, createStaff, createVideo } from './helpers/b4';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

describe('admin dashboard contract (apps/admin zod schemas)', () => {
  let ctx: TestApp;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('every admin endpoint answers in the shape the dashboard parses', async () => {
    await resetDb(ctx);
    const staff = await createStaff(ctx);
    const admin = as(ctx, staff.admin);
    const sa = as(ctx, staff.superAdmin);
    const author = await createLoggedInUser(ctx);
    const reporter = await createLoggedInUser(ctx);
    const reporter2 = await createLoggedInUser(ctx);
    const video = await createVideo(ctx, author.user.id, { hashtags: ['contract'] });
    const failed = await createVideo(ctx, author.user.id, { published: false });
    await ctx.prisma.video.update({
      where: { id: failed.id },
      data: { processingStatus: 'FAILED', processingError: 'ffmpeg: boom' },
    });
    const comment = await createComment(ctx, video.id, author.user.id, 'hello world');

    const check = async <T extends z.ZodType>(
      label: string,
      schema: T,
      res: Promise<{ status: number; body: unknown }>,
    ): Promise<z.infer<T>> => {
      const r = await res;
      expect([label, r.status < 300]).toEqual([label, true]);
      const parsed = schema.safeParse(r.body);
      if (!parsed.success) {
        throw new Error(
          `${label}: ${JSON.stringify(parsed.error.issues.slice(0, 5))}\n${JSON.stringify(r.body).slice(0, 600)}`,
        );
      }
      return parsed.data;
    };
    const page = <T extends z.ZodType>(item: T) => S.pageOf(item);

    // data that makes the moderation / verification screens non-trivial
    await as(ctx, reporter)
      .post(`/videos/${video.id}/report`, { reason: 'SPAM', details: 'x' })
      .expect(201);
    await as(ctx, reporter2)
      .post(`/comments/${comment.id}/report`, { reason: 'HARASSMENT' })
      .expect(201);
    const rule = await check(
      'create rule',
      S.moderationRuleSchema,
      admin.post('/admin/moderation/rules', {
        name: 'spam words',
        type: 'KEYWORD',
        pattern: 'free money',
        appliesTo: ['CAPTION', 'COMMENT'],
        action: 'FLAG',
        severity: 4,
        isActive: true,
      }),
    );
    await check(
      'update rule',
      S.moderationRuleSchema,
      admin.patch(`/admin/moderation/rules/${rule.id}`, { severity: 6 }),
    );
    await check('rules', page(S.moderationRuleSchema), admin.get('/admin/moderation/rules'));

    const cases = await check(
      'cases',
      page(S.moderationCaseRowSchema),
      admin.get('/admin/moderation/cases?status=OPEN&sort=priority'),
    );
    expect(cases.items.length).toBe(2);
    await check(
      'case detail',
      S.moderationCaseDetailSchema,
      admin.get(`/admin/moderation/cases/${cases.items[0].id}`),
    );
    await admin.post(`/admin/moderation/cases/${cases.items[0].id}/assign`, {}).expect(200);
    await admin
      .post(`/admin/moderation/cases/${cases.items[0].id}/notes`, { body: 'checking' })
      .expect(201);
    await check(
      'case detail (assigned)',
      S.moderationCaseDetailSchema,
      admin.get(`/admin/moderation/cases/${cases.items[0].id}`),
    );
    const commentCase = cases.items.find((c) => c.targetType === 'COMMENT') ?? cases.items[1];
    await admin
      .post(`/admin/moderation/cases/${commentCase.id}/resolve`, {
        resolution: 'CONTENT_REMOVED',
        note: 'abusive',
        remove: true,
      })
      .expect(200);
    await check('actions', page(S.moderationActionSchema), admin.get('/admin/moderation/actions'));

    const appealUser = await login(ctx, author.user.email, author.password);
    const decisions = (await as(ctx, appealUser).get('/me/moderation').expect(200)).body
      .items as Array<{ id: string }>;
    expect(decisions.length).toBeGreaterThan(0);
    await as(ctx, appealUser)
      .post('/me/appeals', { actionId: decisions[0].id, message: 'This was a misunderstanding.' })
      .expect(201);
    const appeals = await check(
      'appeals',
      page(S.appealSchema),
      admin.get('/admin/moderation/appeals?status=PENDING'),
    );
    expect(appeals.items).toHaveLength(1);
    // reviewer must differ from the moderator who took the decision
    await sa
      .post(`/admin/moderation/appeals/${appeals.items[0].id}/resolve`, {
        status: 'UPHELD',
        note: 'decision stands',
      })
      .expect(200);

    // verification queue
    await sa.put('/admin/settings/verification.enabled', { value: true }).expect(200);
    const doc = await ctx.prisma.mediaAsset.create({
      data: {
        id: randomUUID(),
        ownerId: reporter.user.id,
        purpose: 'VERIFICATION_DOCUMENT',
        key: `verification/${reporter.user.id}/d.jpg`,
        mimeType: 'image/jpeg',
        sizeBytes: 100,
        status: 'UPLOADED',
        isPrivate: true,
        uploadedAt: new Date(),
      },
    });
    await as(ctx, reporter)
      .post('/me/verification', {
        category: 'creator',
        fullName: 'Rep Orter',
        statement: 'I make videos about tech.',
        links: ['https://example.com'],
        documentUploadIds: [doc.id],
      })
      .expect(201);
    const queue = await check(
      'verification',
      page(S.verificationRequestSchema),
      admin.get('/admin/verification-requests?status=PENDING'),
    );
    expect(queue.items[0].submittedInfo.documents).toHaveLength(1);

    // users
    const users = await check(
      'users',
      page(S.adminUserRowSchema),
      admin.get('/admin/users?sort=createdAt&order=desc&q=u'),
    );
    expect(users.items.length).toBeGreaterThan(3);
    await check(
      'users filtered',
      page(S.adminUserRowSchema),
      admin.get('/admin/users?role=MODERATOR&status=ACTIVE'),
    );
    const detail = await check(
      'user detail',
      S.adminUserDetailSchema,
      admin.get(`/admin/users/${author.user.id}`),
    );
    expect(detail.counts.videos).toBeGreaterThanOrEqual(1);
    await check(
      'user activity',
      page(S.activityItemSchema),
      admin.get(`/admin/users/${author.user.id}/activity`),
    );

    // videos / comments
    const videos = await check(
      'videos',
      page(S.adminVideoSchema),
      admin.get('/admin/videos?sort=createdAt'),
    );
    expect(videos.items.length).toBe(2);
    await check('video detail', S.adminVideoSchema, admin.get(`/admin/videos/${video.id}`));
    await check(
      'video detail (failed)',
      S.adminVideoSchema,
      admin.get(`/admin/videos/${failed.id}`),
    );
    await check('comments', page(S.adminCommentSchema), admin.get('/admin/comments'));

    // categories / hashtags
    const category = await check(
      'create category',
      S.adminCategorySchema,
      admin.post('/admin/categories', {
        slug: 'contract-cat',
        name: 'Contract',
        description: null,
        iconKey: null,
        sortOrder: 3,
        isActive: true,
        translations: { ar: { name: 'عقد', description: 'وصف' } },
      }),
    );
    await check(
      'update category',
      S.adminCategorySchema,
      admin.patch(`/admin/categories/${category.id}`, { name: 'Contract 2', isActive: false }),
    );
    await check('categories', page(S.adminCategorySchema), admin.get('/admin/categories'));
    const tags = await check(
      'hashtags',
      page(S.adminHashtagSchema),
      admin.get('/admin/hashtags?q=contract'),
    );
    expect(tags.items[0].tag).toBe('contract');

    // audit and settings
    const audit = await check(
      'audit logs',
      page(S.auditLogSchema),
      admin.get('/admin/audit-logs?sort=createdAt&order=desc'),
    );
    expect(audit.items.length).toBeGreaterThan(3);
    await check('settings', S.settingsListSchema, admin.get('/admin/settings'));
    await check(
      'setting update',
      S.settingSchema,
      sa.put('/admin/settings/verification.enabled', { value: true }),
    );

    // analytics
    const to = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 13 * 86_400_000).toISOString().slice(0, 10);
    await check('overview', S.dashboardOverviewSchema, admin.get('/admin/dashboard/overview'));
    await check(
      'growth',
      S.growthSchema,
      admin.get(`/admin/analytics/growth?from=${from}&to=${to}&interval=day`),
    );
    await check(
      'growth weekly',
      S.growthSchema,
      admin.get(`/admin/analytics/growth?from=${from}&to=${to}&interval=week`),
    );
    await check(
      'content analytics',
      S.contentAnalyticsSchema,
      admin.get(`/admin/analytics/content?from=${from}&to=${to}`),
    );
    await check('retention', S.retentionSchema, admin.get('/admin/analytics/retention'));
    await check(
      'moderation stats',
      S.moderationStatsSchema,
      admin.get('/admin/analytics/moderation'),
    );
    await check('storage stats', S.storageStatsSchema, admin.get('/admin/analytics/storage'));
    await check(
      'processing stats',
      S.processingStatsSchema,
      admin.get('/admin/analytics/processing'),
    );
  });
});
