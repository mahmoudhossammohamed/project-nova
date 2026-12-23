import { createLoggedInUser, createUser } from './helpers/factories';
import { as, createStaff, createVideo } from './helpers/b4';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const DAY = 86_400_000;
const utcMidnight = () => new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
const ago = (days: number, hours = 12) =>
  new Date(utcMidnight().getTime() - days * DAY + hours * 3_600_000);
const dayStr = (days: number) =>
  new Date(utcMidnight().getTime() - days * DAY).toISOString().slice(0, 10);

describe('analytics computed from real data', () => {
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

  async function member(daysAgo: number) {
    const { user } = await createUser(ctx);
    await ctx.prisma.user.update({ where: { id: user.id }, data: { createdAt: ago(daysAgo) } });
    return user.id;
  }
  const active = (userId: string, daysAgo: number) =>
    ctx.prisma
      .$executeRaw`INSERT INTO user_daily_activity ("userId", day) VALUES (${userId}::uuid, ${dayStr(daysAgo)}::date) ON CONFLICT DO NOTHING`;

  it('growth, retention and overview match hand-computed numbers; moderators may read, users may not', async () => {
    const staff = await createStaff(ctx);
    await ctx.prisma.user.updateMany({
      where: {
        id: {
          in: [
            staff.moderator.user.id,
            staff.admin.user.id,
            staff.superAdmin.user.id,
            staff.user.user.id,
          ],
        },
      },
      data: { createdAt: ago(60) },
    });
    const [a, b, c, d, e, f] = [
      await member(5),
      await member(5),
      await member(5),
      await member(5),
      await member(10),
      await member(10),
    ];
    for (const [u, day] of [
      [a, 4],
      [b, 4],
      [e, 9],
      [e, 3],
      [c, 1],
    ] as const)
      await active(u, day);
    void d;
    void f;

    const mod = as(ctx, staff.moderator);
    await as(ctx, staff.user).get('/admin/analytics/growth').expect(403);

    const growth = (
      await mod.get(`/admin/analytics/growth?from=${dayStr(10)}&to=${dayStr(0)}`).expect(200)
    ).body;
    expect(growth).toHaveLength(11);
    const at = (date: string) => growth.find((p: { date: string }) => p.date === date);
    expect(at(dayStr(5))).toMatchObject({ newUsers: 4, activeUsers: 0 });
    expect(at(dayStr(10))).toMatchObject({ newUsers: 2 });
    expect(at(dayStr(4))).toMatchObject({ newUsers: 0, activeUsers: 2 });
    expect(at(dayStr(9)).activeUsers).toBe(1);
    expect(at(dayStr(3)).activeUsers).toBe(1);
    await mod.get(`/admin/analytics/growth?from=${dayStr(0)}&to=${dayStr(10)}`).expect(400);

    const retention = (await mod.get('/admin/analytics/retention').expect(200)).body.cohorts;
    const cohort = (date: string) =>
      retention.find((r: { cohortDate: string }) => r.cohortDate === date);
    expect(cohort(dayStr(5))).toEqual({
      cohortDate: dayStr(5),
      size: 4,
      d1: 0.5,
      d7: null,
      d30: null,
    });
    expect(cohort(dayStr(10))).toEqual({
      cohortDate: dayStr(10),
      size: 2,
      d1: 0.5,
      d7: 0.5,
      d30: null,
    });

    const overview = (await mod.get('/admin/dashboard/overview').expect(200)).body;
    expect(overview.totalUsers).toBe(10);
    expect(overview.newUsers.d30).toBe(6);
    // a, b, e (day-3), c (day-1) plus the staff members whose requests were tracked today
    const todays = await ctx.prisma.userDailyActivity.count({
      where: { day: new Date(dayStr(0)) },
    });
    expect(overview.activeUsers.d7).toBe(4 + todays);
    expect(overview.activeUsers.d30).toBeGreaterThanOrEqual(4);
  });

  it('storage by purpose, content and processing stats come from real rows', async () => {
    const staff = await createStaff(ctx);
    const author = await createLoggedInUser(ctx);
    const v1 = await createVideo(ctx, author.user.id, { hashtags: ['alpha'] });
    const v2 = await createVideo(ctx, author.user.id, { hashtags: ['alpha', 'beta'] });
    const v3 = await createVideo(ctx, author.user.id, { published: false });
    await ctx.prisma.video.update({
      where: { id: v3.id },
      data: { processingStatus: 'FAILED', processingError: 'ffmpeg exploded', sizeBytes: null },
    });
    const stamp = (id: string, seconds: number) =>
      ctx.prisma
        .$executeRaw`UPDATE videos SET "createdAt" = now() - interval '2 hours', "updatedAt" = now() - interval '2 hours' + ${seconds} * interval '1 second' WHERE id = ${id}::uuid`;
    await ctx.prisma.videoView.createMany({
      data: Array.from({ length: 7 }, () => ({ videoId: v1.id, watchedMs: 500 })),
    });
    await stamp(v1.id, 60);
    await stamp(v2.id, 120);
    const stages = (id: string, queuedS: number, procS: number) =>
      ctx.prisma.$executeRaw`UPDATE videos SET "processingQueuedAt" = now() - interval '1 hour',
          "processingStartedAt" = now() - interval '1 hour' + ${queuedS} * interval '1 second',
          "processingCompletedAt" = now() - interval '1 hour' + ${queuedS + procS} * interval '1 second'
          WHERE id = ${id}::uuid`;
    await stages(v1.id, 10, 60);
    await stages(v2.id, 20, 100);
    await ctx.prisma.video.update({
      where: { id: v3.id },
      data: { processingCompletedAt: new Date() },
    });
    for (const [purpose, size] of [
      ['AVATAR', 1000],
      ['AVATAR', 500],
      ['VERIFICATION_DOCUMENT', 3000],
    ] as const) {
      await ctx.prisma.mediaAsset.create({
        data: {
          ownerId: author.user.id,
          purpose,
          key: `k/${purpose}/${size}`,
          mimeType: 'image/jpeg',
          sizeBytes: size,
          status: 'UPLOADED',
        },
      });
    }
    await ctx.prisma.mediaAsset.create({
      data: {
        ownerId: author.user.id,
        purpose: 'AVATAR',
        key: 'k/pending',
        mimeType: 'image/jpeg',
        sizeBytes: 999_999,
        status: 'PENDING',
      },
    });

    const mod = as(ctx, staff.moderator);
    const storage = (await mod.get('/admin/analytics/storage').expect(200)).body;
    expect(storage.byPurpose).toEqual([
      { purpose: 'AVATAR', bytes: 1500, files: 2 },
      { purpose: 'VERIFICATION_DOCUMENT', bytes: 3000, files: 1 },
    ]);
    expect(storage.processedVideoBytes).toBe(10_000);
    expect(storage.totalBytes).toBe(14_500);
    expect((await mod.get('/admin/dashboard/overview').expect(200)).body.storageBytes).toBe(14_500);

    const processing = (await mod.get('/admin/analytics/processing').expect(200)).body;
    expect(processing.byStatus).toEqual([
      { status: 'FAILED', count: 1 },
      { status: 'READY', count: 2 },
    ]);
    expect(processing.averageDurationSeconds).toBe(90);
    expect(processing.failuresLast24h).toBe(1);
    expect(processing.last30Days).toEqual({
      finished: 3,
      failureRate: 0.3333,
      rejectionRate: 0,
      queueWaitSeconds: { p50: 15, p95: 19.5 },
      processingSeconds: { p50: 80, p95: 98 },
    });
    expect(processing.recentFailures[0]).toMatchObject({
      videoId: v3.id,
      error: 'ffmpeg exploded',
    });

    const content = (await mod.get('/admin/analytics/content').expect(200)).body;
    expect(content.topCategories[0]).toMatchObject({ slug: null, videos: 2 });
    expect(content.topVideos[0]).toMatchObject({ id: v1.id, views: 7 });
  });

  it('playback quality follows the documented metric definitions', async () => {
    const staff = await createStaff(ctx);
    const user = await createLoggedInUser(ctx);
    const today = ago(0, 1);
    const yesterday = ago(1);
    let n = 0;
    const ev = (
      type: string,
      session: string,
      video: string,
      properties: Record<string, unknown> = {},
      platform = 'ios',
      occurredAt = today,
    ) => ({
      id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
      type,
      platform,
      occurredAt,
      sessionId: session,
      videoId: video,
      properties: properties as object,
    });
    const [va, vb, vc] = [
      '10000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000002',
      '10000000-0000-4000-8000-000000000003',
    ];
    await ctx.prisma.analyticsEvent.createMany({
      data: [
        // 4 distinct (session, video) impressions; the duplicate impression must not inflate the denominator.
        ev('video_impression', 's1', va),
        ev('video_impression', 's1', va),
        ev('video_impression', 's1', vb),
        ev('video_impression', 's2', va),
        ev('video_impression', 's2', vc, {}, 'android'),
        ev('video_view_start', 's1', va, { startupMs: 100 }),
        ev('video_view_start', 's1', vb, { startupMs: 300 }),
        ev('video_view_start', 's2', vc, { startupMs: 500 }, 'android'),
        ev('video_completed', 's1', va, { watchedMs: 9000, durationMs: 9000 }),
        ev('video_skipped', 's1', vb, { watchedMs: 1200, durationMs: 9000 }),
        ev('video_skipped', 's2', vc, { watchedMs: 7000, durationMs: 9000 }, 'android'),
        ev('playback_error', 's2', va, { code: 'NET', fatal: true }),
        ev('playback_error', 's2', va, { code: 'STALL', fatal: false }),
        ev('video_view_start', 's3', va, { startupMs: 900 }, 'ios', yesterday),
        // Outside the range: ignored.
        ev('video_view_start', 's4', va, { startupMs: 9999 }, 'ios', ago(40)),
      ],
    });

    await as(ctx, user).get('/admin/analytics/playback').expect(403);
    const body = (
      await as(ctx, staff.moderator)
        .get(`/admin/analytics/playback?from=${dayStr(1)}&to=${dayStr(0)}`)
        .expect(200)
    ).body;
    expect(body.totals).toEqual({
      impressions: 4,
      viewStarts: 4,
      startRate: 0.75, // s3 has no impression → 3 of 4 impressed pairs started
      completionRate: 0.25,
      skipRate: 0.25, // only the 1.2 s skip counts as a quick skip
      playbackErrors: 2,
      playbackFailureRate: 0.2, // 1 fatal ÷ (4 starts + 1 fatal)
      startupMs: { p50: 400, p95: 840 },
    });
    expect(body.byPlatform.map((p: { platform: string }) => p.platform)).toEqual([
      'android',
      'ios',
    ]);
    expect(body.series).toHaveLength(2);
    expect(body.series[0]).toMatchObject({ day: dayStr(1), viewStarts: 1, startRate: null });
    expect(body.series[1]).toMatchObject({ day: dayStr(0), viewStarts: 3 });

    await as(ctx, staff.moderator)
      .get(`/admin/analytics/playback?from=${dayStr(0)}&to=${dayStr(1)}`)
      .expect(400);
  });

  it('moderation analytics reflect cases, reports and resolutions', async () => {
    const staff = await createStaff(ctx);
    const author = await createLoggedInUser(ctx);
    const r1 = await createLoggedInUser(ctx);
    const r2 = await createLoggedInUser(ctx);
    const v = await createVideo(ctx, author.user.id);
    await as(ctx, r1).post(`/videos/${v.id}/report`, { reason: 'SPAM' }).expect(201);
    await as(ctx, r2).post(`/videos/${v.id}/report`, { reason: 'SPAM' }).expect(201);
    const mod = as(ctx, staff.moderator);
    let m = (await mod.get('/admin/analytics/moderation').expect(200)).body;
    expect(m.openReports).toBe(2);
    expect(m.reportsByReason).toEqual([{ reason: 'SPAM', count: 2 }]);
    const c = await ctx.prisma.moderationCase.findFirstOrThrow();
    await mod
      .post(`/admin/moderation/cases/${c.id}/resolve`, { resolution: 'NO_ACTION', note: 'fine' })
      .expect(200);
    await ctx.redis.client.flushdb();
    m = (await mod.get('/admin/analytics/moderation').expect(200)).body;
    expect(m.openReports).toBe(0);
    expect(m.resolutions).toEqual([{ resolution: 'NO_ACTION', count: 1 }]);
    expect(m.averageResolutionHours).not.toBeNull();
  });

  it("creator analytics count only the caller's videos per day and hide foreign videos", async () => {
    const creator = await createLoggedInUser(ctx);
    const other = await createLoggedInUser(ctx);
    const fan = await createLoggedInUser(ctx);
    const video = await createVideo(ctx, creator.user.id);
    const foreign = await createVideo(ctx, other.user.id);
    for (const [vid, n] of [
      [video.id, 3],
      [foreign.id, 5],
    ] as const) {
      for (let i = 0; i < n; i += 1) {
        await ctx.prisma.videoView.create({
          data: {
            videoId: vid,
            viewerId: fan.user.id,
            watchedMs: 1000,
            completed: i === 0,
            createdAt: ago(1),
          },
        });
      }
    }
    await ctx.prisma.videoLike.create({
      data: { userId: fan.user.id, videoId: video.id, createdAt: ago(1) },
    });
    await ctx.prisma.follow.create({
      data: { followerId: fan.user.id, followingId: creator.user.id, createdAt: ago(2) },
    });
    await ctx.prisma.video.update({
      where: { id: video.id },
      data: { viewsCount: 3, likesCount: 1 },
    });

    const me = as(ctx, creator);
    const overview = (await me.get('/analytics/me/overview?range=7d').expect(200)).body;
    expect(overview.totals).toMatchObject({
      views: 3,
      likes: 1,
      followersGained: 1,
      engagementRate: 0.3333,
    });
    expect(overview.series.find((p: { date: string }) => p.date === dayStr(1))).toMatchObject({
      views: 3,
      likes: 1,
    });
    expect(
      overview.series.find((p: { date: string }) => p.date === dayStr(2)).followersGained,
    ).toBe(1);

    const list = (await me.get('/analytics/me/videos').expect(200)).body;
    expect(list.items.map((i: { id: string }) => i.id)).toEqual([video.id]);
    const detail = (await me.get(`/analytics/videos/${video.id}`).expect(200)).body;
    expect(detail.watch.completionRate).toBeCloseTo(0.3333, 3);
    await me.get(`/analytics/videos/${foreign.id}`).expect(404);
  });
});
