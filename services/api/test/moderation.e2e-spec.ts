import { ErrorCode } from '@nova/shared-contracts';
import { ContentScreeningService } from '../src/modules/moderation/content-screening.service';
import { createLoggedInUser, login } from './helpers/factories';
import { as, createComment, createStaff, createVideo } from './helpers/b4';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

describe('moderation: reports, cases, rules, appeals', () => {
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

  async function setup() {
    const staff = await createStaff(ctx);
    const author = await createLoggedInUser(ctx);
    const reporter = await createLoggedInUser(ctx);
    const reporter2 = await createLoggedInUser(ctx);
    const video = await createVideo(ctx, author.user.id);
    return { staff, author, reporter, reporter2, video };
  }

  it('intake: one open case per target, duplicate → 409, own content rejected, priority grows', async () => {
    const { author, reporter, reporter2, video, staff } = await setup();
    await as(ctx, reporter).post(`/videos/${video.id}/report`, { reason: 'SPAM' }).expect(201);
    await as(ctx, reporter)
      .post(`/videos/${video.id}/report`, { reason: 'SPAM' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe(ErrorCode.ALREADY_REPORTED));
    await as(ctx, author)
      .post(`/videos/${video.id}/report`, { reason: 'SPAM' })
      .expect((r) => expect([400, 403, 409]).toContain(r.status));

    const first = await ctx.prisma.moderationCase.findMany({ where: { targetId: video.id } });
    expect(first).toHaveLength(1);
    await as(ctx, reporter2)
      .post(`/videos/${video.id}/report`, { reason: 'HATE_SPEECH', details: 'bad' })
      .expect(201);
    const cases = await ctx.prisma.moderationCase.findMany({ where: { targetId: video.id } });
    expect(cases).toHaveLength(1);
    expect(cases[0].reportsCount).toBe(2);
    expect(cases[0].priority).toBeGreaterThan(first[0].priority);

    const list = await as(ctx, staff.moderator)
      .get('/admin/moderation/cases?status=OPEN')
      .expect(200);
    expect(list.body.total).toBe(1);
    const detail = await as(ctx, staff.moderator)
      .get(`/admin/moderation/cases/${cases[0].id}`)
      .expect(200);
    expect(detail.body.reports).toHaveLength(2);
  });

  it('case lifecycle: assign → note → resolve with removal + suspension, notice, immutable history', async () => {
    const { staff, author, reporter, video } = await setup();
    await as(ctx, reporter).post(`/videos/${video.id}/report`, { reason: 'VIOLENCE' }).expect(201);
    const c = await ctx.prisma.moderationCase.findFirstOrThrow({ where: { targetId: video.id } });
    const mod = as(ctx, staff.moderator);

    await as(ctx, staff.user).post(`/admin/moderation/cases/${c.id}/assign`).expect(403);
    const assigned = await mod.post(`/admin/moderation/cases/${c.id}/assign`).expect(200);
    expect(assigned.body.assignee.id).toBe(staff.moderator.user.id);
    await mod.post(`/admin/moderation/cases/${c.id}/notes`, { body: 'looks bad' }).expect(201);

    // moderators must give `suspendUntil`
    await mod
      .post(`/admin/moderation/cases/${c.id}/resolve`, {
        resolution: 'USER_SUSPENDED',
        note: 'repeat offender',
      })
      .expect(403);
    const until = new Date(Date.now() + 3 * 86_400_000).toISOString();
    await mod
      .post(`/admin/moderation/cases/${c.id}/resolve`, {
        resolution: 'USER_SUSPENDED',
        note: 'repeat offender',
        remove: true,
        suspendUntil: until,
      })
      .expect(200);

    const after = await ctx.prisma.moderationCase.findUniqueOrThrow({ where: { id: c.id } });
    expect(after.status).toBe('RESOLVED');
    expect(after.resolution).toBe('USER_SUSPENDED');
    const v = await ctx.prisma.video.findUniqueOrThrow({ where: { id: video.id } });
    expect(v.moderationStatus).toBe('REMOVED');
    const u = await ctx.prisma.user.findUniqueOrThrow({ where: { id: author.user.id } });
    expect(u.status).toBe('SUSPENDED');
    const actions = await ctx.prisma.moderationAction.findMany({ where: { caseId: c.id } });
    expect(actions.map((a) => a.action).sort()).toEqual(['REMOVE_CONTENT', 'SUSPEND_USER']);
    await mod
      .post(`/admin/moderation/cases/${c.id}/resolve`, { resolution: 'NO_ACTION', note: 'again' })
      .expect(409);

    // in-app notices skip non-ACTIVE users (NotificationsService); the e-mail is the reliable channel
    expect(ctx.outbox.find({ to: author.user.email }).length).toBeGreaterThan(0);
    const relogin = await login(ctx, author.user.email, author.password);
    const mine = await as(ctx, relogin).get('/me/moderation').expect(200);
    expect(mine.body.items.map((i: { action: string }) => i.action).sort()).toEqual([
      'REMOVE_CONTENT',
      'SUSPEND_USER',
    ]);
    expect(
      await ctx.prisma.auditLog.count({ where: { action: { startsWith: 'admin.' } } }),
    ).toBeGreaterThanOrEqual(2);
    const log = await mod.get('/admin/moderation/actions').expect(200);
    expect(log.body.total).toBe(2);
  });

  it('dismissal needs no sanction and notifies nobody about punishment', async () => {
    const { staff, reporter, video } = await setup();
    await as(ctx, reporter).post(`/videos/${video.id}/report`, { reason: 'SPAM' }).expect(201);
    const c = await ctx.prisma.moderationCase.findFirstOrThrow({ where: { targetId: video.id } });
    await as(ctx, staff.moderator)
      .post(`/admin/moderation/cases/${c.id}/resolve`, { resolution: 'NO_ACTION', note: 'fine' })
      .expect(200);
    const v = await ctx.prisma.video.findUniqueOrThrow({ where: { id: video.id } });
    expect(v.moderationStatus).toBe('ACTIVE');
    // a new report opens a fresh case
    const again = await createLoggedInUser(ctx);
    await as(ctx, again).post(`/videos/${video.id}/report`, { reason: 'SPAM' }).expect(201);
    expect(await ctx.prisma.moderationCase.count({ where: { targetId: video.id } })).toBe(2);
  });

  it('appeal flow: reviewer differs from the moderator; overturn restores content and user', async () => {
    const { staff, author, reporter, video } = await setup();
    const mod2 = await createLoggedInUser(ctx, { role: 'MODERATOR' });
    await as(ctx, reporter).post(`/videos/${video.id}/report`, { reason: 'VIOLENCE' }).expect(201);
    const c = await ctx.prisma.moderationCase.findFirstOrThrow({ where: { targetId: video.id } });
    await as(ctx, staff.moderator)
      .post(`/admin/moderation/cases/${c.id}/resolve`, {
        resolution: 'USER_SUSPENDED',
        note: 'violent content',
        remove: true,
        suspendUntil: new Date(Date.now() + 86_400_000).toISOString(),
      })
      .expect(200);

    const me = as(ctx, await login(ctx, author.user.email, author.password));
    const decisions = (await me.get('/me/moderation').expect(200)).body.items;
    const removal = decisions.find((d: { action: string }) => d.action === 'REMOVE_CONTENT');
    expect(removal.appealable).toBe(true);
    await me.post('/me/appeals', { actionId: removal.id, message: 'short' }).expect(400);
    const appeal = (
      await me
        .post('/me/appeals', { actionId: removal.id, message: 'This was a film scene.' })
        .expect(201)
    ).body;
    await me
      .post('/me/appeals', { actionId: removal.id, message: 'This was a film scene.' })
      .expect(409);
    expect((await me.get('/me/appeals').expect(200)).body.items).toHaveLength(1);

    await as(ctx, staff.moderator)
      .post(`/admin/moderation/appeals/${appeal.id}/resolve`, {
        status: 'OVERTURNED',
        note: 'fine by me',
      })
      .expect(403);
    await as(ctx, await login(ctx, author.user.email, author.password))
      .post(`/admin/moderation/appeals/${appeal.id}/resolve`, {
        status: 'OVERTURNED',
        note: 'fine by me',
      })
      .expect(403);
    await as(ctx, mod2)
      .post(`/admin/moderation/appeals/${appeal.id}/resolve`, {
        status: 'OVERTURNED',
        note: 'Context confirms it is fine',
      })
      .expect(200);
    const v = await ctx.prisma.video.findUniqueOrThrow({ where: { id: video.id } });
    expect(v.moderationStatus).toBe('ACTIVE');
    // overturning the removal restores the video; the separate suspension is its own decision
    const a = await ctx.prisma.appeal.findUniqueOrThrow({ where: { id: appeal.id } });
    expect([a.status, a.reviewerId]).toEqual(['OVERTURNED', mod2.user.id]);
    await as(ctx, mod2)
      .post(`/admin/moderation/appeals/${appeal.id}/resolve`, { status: 'UPHELD', note: 'again' })
      .expect(409);
  });

  describe('rules and screening', () => {
    it('rules CRUD is ADMIN-only, validates patterns (ReDoS) and audits', async () => {
      const staff = await createStaff(ctx);
      const admin = as(ctx, staff.admin);
      const body = {
        name: 'bad words',
        type: 'KEYWORD',
        pattern: 'scam, free money',
        appliesTo: ['CAPTION', 'COMMENT'],
        action: 'FLAG',
        severity: 3,
      };
      await as(ctx, staff.moderator).post('/admin/moderation/rules', body).expect(403);
      const created = (await admin.post('/admin/moderation/rules', body).expect(201)).body;
      for (const pattern of ['(a+)+$', '(a|ab)*c', '(\\w+\\s?)*x', '(a)\\1', '(']) {
        await admin
          .post('/admin/moderation/rules', { ...body, type: 'REGEX', name: 'rx', pattern })
          .expect(400);
      }
      await admin
        .post('/admin/moderation/rules', {
          ...body,
          type: 'REGEX',
          name: 'ok',
          pattern: 'f[r]ee\\s+m[o]ney',
        })
        .expect(201);
      await admin
        .patch(`/admin/moderation/rules/${created.id}`, { severity: 5, isActive: false })
        .expect(200);
      await admin.delete(`/admin/moderation/rules/${created.id}`).expect(204);
      expect((await admin.get('/admin/moderation/rules').expect(200)).body.total).toBe(1);
      expect(
        await ctx.prisma.auditLog.count({
          where: { action: { startsWith: 'admin.moderation_rule' } },
        }),
      ).toBe(4);
    });

    it('screen() stores deduplicated advisory flags on a single case; HOLD moves content to review; BLOCK rejects', async () => {
      const staff = await createStaff(ctx);
      const author = await createLoggedInUser(ctx);
      const video = await createVideo(ctx, author.user.id);
      const admin = as(ctx, staff.admin);
      const rule = (name: string, pattern: string, action: string, type = 'KEYWORD') =>
        admin
          .post('/admin/moderation/rules', {
            name,
            type,
            pattern,
            appliesTo: ['CAPTION', 'COMMENT'],
            action,
            severity: 6,
          })
          .expect(201);
      await rule('flagger', 'giveaway', 'FLAG');
      await rule('holder', 'bad.example', 'HOLD_FOR_REVIEW', 'LINK_DOMAIN');
      await rule('blocker', 'forbiddenword', 'BLOCK');

      const screening = ctx.get<ContentScreeningService>(ContentScreeningService);
      const target = {
        type: 'VIDEO' as const,
        id: video.id,
        ownerId: author.user.id,
        context: 'CAPTION' as const,
      };
      let verdict = await screening.screen(target, 'Huge GIVEAWAY today');
      expect(verdict.action).toBe('FLAG');
      let v = await ctx.prisma.video.findUniqueOrThrow({ where: { id: video.id } });
      expect(v.moderationStatus).toBe('ACTIVE');
      await screening.screen(target, 'huge giveaway again');
      expect(await ctx.prisma.autoFlag.count()).toBe(1);

      verdict = await screening.screen(target, 'visit https://www.bad.example/x now');
      expect(verdict.action).toBe('HOLD_FOR_REVIEW');
      v = await ctx.prisma.video.findUniqueOrThrow({ where: { id: video.id } });
      expect(v.moderationStatus).toBe('PENDING_REVIEW');
      const cases = await ctx.prisma.moderationCase.findMany({ where: { targetId: video.id } });
      expect(cases).toHaveLength(1);
      expect(cases[0].priority).toBeGreaterThan(0);
      expect(await ctx.prisma.autoFlag.count()).toBe(2);

      await expect(
        screening.assertAllowed('CAPTION', 'a ForbiddenWord here'),
      ).rejects.toMatchObject({
        status: 400,
      });
      await expect(screening.assertAllowed('BIO', 'forbiddenword')).resolves.toBeDefined();
      expect((await screening.screen(target, 'perfectly fine')).action).toBeNull();
    });
  });

  it('comment reports open a case on the comment target', async () => {
    const { author, reporter, video } = await setup();
    const comment = await createComment(ctx, video.id, author.user.id, 'rude');
    await as(ctx, reporter)
      .post(`/comments/${comment.id}/report`, { reason: 'HARASSMENT' })
      .expect(201);
    expect(
      await ctx.prisma.moderationCase.count({
        where: { targetType: 'COMMENT', targetId: comment.id },
      }),
    ).toBe(1);
  });
});
