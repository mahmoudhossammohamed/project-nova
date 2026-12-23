import { randomUUID } from 'node:crypto';
import { JOBS } from '@nova/shared-contracts';
import { MaintenanceService } from '../src/common/maintenance';
import { AccountPurgeService } from '../src/modules/users/account-purge.service';
import { counterMismatches, syncCounters } from './helpers/counters';
import { auth, createLoggedInUser, createUser, login } from './helpers/factories';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const DAY = 86_400_000;

describe('account purge (delete-expired-accounts)', () => {
  let ctx: TestApp;
  let purger: AccountPurgeService;

  beforeAll(async () => {
    ctx = await createTestApp();
    purger = ctx.get<AccountPurgeService>(AccountPurgeService);
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
  });

  /** Rows that still point at the user through ANY foreign key (discovered from the catalogue). */
  async function remainingReferences(userId: string): Promise<string[]> {
    const fks = await ctx.prisma.$queryRaw<Array<{ table: string; column: string }>>`
      SELECT con.conrelid::regclass::text AS "table", att.attname::text AS "column"
      FROM pg_constraint con
      JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY (con.conkey)
      WHERE con.contype = 'f' AND con.confrelid = 'users'::regclass`;
    const found: string[] = [];
    for (const fk of fks) {
      const rows = await ctx.prisma.$queryRawUnsafe<Array<{ n: number }>>(
        `SELECT count(*)::int AS n FROM ${fk.table} WHERE "${fk.column}" = $1::uuid`,
        userId,
      );
      if ((rows[0]?.n ?? 0) > 0) found.push(`${fk.table}.${fk.column}`);
    }
    // references without a foreign key
    const loose = await ctx.prisma.$queryRawUnsafe<Array<{ what: string }>>(
      `SELECT 'notifications.entityId' AS what FROM notifications WHERE "entityType" = 'user' AND "entityId" = $1
       UNION ALL SELECT 'messages.sharedUserId' FROM messages WHERE "sharedUserId" = $1::uuid
       UNION ALL SELECT 'comments.replyToUserId' FROM comments WHERE "replyToUserId" = $1::uuid`,
      userId,
    );
    return [...found, ...loose.map((r) => r.what)];
  }

  interface World {
    victim: string;
    alice: string;
    bob: string;
    carol: string;
    videos: { vv1: string; vv2: string; av1: string; bv1: string };
    comments: Record<'c1' | 'c3' | 'c4' | 'c6' | 'c7' | 'c8', string>;
    projects: { pv: string; pa: string };
    stories: { sa: string; sv: string };
    cases: { reported: string; aboutVictim: string };
    hashtags: { nova: string; solo: string };
  }

  /** A web of data around the victim that exercises every cascade, counter and loose reference. */
  async function seedWorld(options: { scheduledDaysFromNow?: number } = {}): Promise<World> {
    const p = ctx.prisma;
    const victimUser = await createUser(ctx, {
      username: 'victim',
      email: 'victim@example.com',
      status: 'PENDING_DELETION',
      deletionScheduledAt: new Date(Date.now() + (options.scheduledDaysFromNow ?? -1) * DAY),
    });
    const alice = (await createUser(ctx, { username: 'alice' })).user.id;
    const bob = (await createUser(ctx, { username: 'bob' })).user.id;
    const carol = (await createUser(ctx, { username: 'carol', isPrivate: true })).user.id;
    const victim = victimUser.user.id;
    const published = { publishedAt: new Date(), processingStatus: 'READY' as const };

    const vv1 = await p.video.create({ data: { authorId: victim, caption: 'v1', ...published } });
    const vv2 = await p.video.create({
      data: { authorId: victim, caption: 'v2 (deleted)', ...published, deletedAt: new Date() },
    });
    const av1 = await p.video.create({ data: { authorId: alice, caption: 'a1', ...published } });
    const bv1 = await p.video.create({ data: { authorId: bob, caption: 'b1', ...published } });

    const nova = await p.hashtag.create({ data: { tag: 'nova' } });
    const solo = await p.hashtag.create({ data: { tag: 'solo' } });
    await p.videoHashtag.createMany({
      data: [
        { videoId: vv1.id, hashtagId: nova.id },
        { videoId: vv1.id, hashtagId: solo.id },
        { videoId: vv2.id, hashtagId: nova.id },
        { videoId: av1.id, hashtagId: nova.id },
      ],
    });

    await p.videoLike.createMany({
      data: [
        { userId: alice, videoId: vv1.id },
        { userId: bob, videoId: vv1.id },
        { userId: victim, videoId: av1.id },
        { userId: victim, videoId: bv1.id },
        { userId: bob, videoId: av1.id },
      ],
    });
    await p.videoSave.createMany({
      data: [
        { userId: victim, videoId: av1.id },
        { userId: alice, videoId: vv1.id },
      ],
    });

    const mk = (data: {
      videoId: string;
      authorId: string;
      body: string;
      parentId?: string;
      replyToUserId?: string;
      deletedAt?: Date;
    }) => p.comment.create({ data });
    const c1 = await mk({ videoId: vv1.id, authorId: alice, body: 'c1' });
    await mk({ videoId: vv1.id, authorId: bob, body: 'c2', parentId: c1.id });
    const c3 = await mk({ videoId: av1.id, authorId: victim, body: 'c3' });
    const c4 = await mk({
      videoId: av1.id,
      authorId: alice,
      body: 'c4',
      parentId: c3.id,
      replyToUserId: victim,
    });
    await mk({ videoId: av1.id, authorId: bob, body: 'c5', parentId: c3.id });
    const c6 = await mk({ videoId: av1.id, authorId: alice, body: 'c6' });
    const c7 = await mk({
      videoId: av1.id,
      authorId: victim,
      body: 'c7',
      parentId: c6.id,
      replyToUserId: alice,
    });
    const c8 = await mk({ videoId: bv1.id, authorId: victim, body: 'c8', deletedAt: new Date() });
    await p.commentLike.createMany({
      data: [
        { userId: victim, commentId: c6.id },
        { userId: bob, commentId: c6.id },
        { userId: alice, commentId: c3.id },
      ],
    });

    await p.follow.createMany({
      data: [
        { followerId: victim, followingId: alice },
        { followerId: victim, followingId: bob },
        { followerId: alice, followingId: victim },
        { followerId: bob, followingId: victim },
        { followerId: alice, followingId: bob },
      ],
    });
    await p.followRequest.create({ data: { requesterId: victim, targetId: carol } });
    await p.block.createMany({
      data: [
        { blockerId: victim, blockedId: bob },
        { blockerId: alice, blockedId: victim },
      ],
    });

    const pv = await p.project.create({ data: { ownerId: victim, name: 'victim project' } });
    const pa = await p.project.create({ data: { ownerId: alice, name: 'alice project' } });
    await p.projectLike.createMany({
      data: [
        { userId: alice, projectId: pv.id },
        { userId: victim, projectId: pa.id },
        { userId: bob, projectId: pa.id },
      ],
    });
    const soon = new Date(Date.now() + DAY);
    const sa = await p.story.create({
      data: {
        authorId: alice,
        mediaType: 'IMAGE',
        mediaKey: `stories/${alice}/s.jpg`,
        expiresAt: soon,
      },
    });
    const sv = await p.story.create({
      data: {
        authorId: victim,
        mediaType: 'IMAGE',
        mediaKey: `stories/${victim}/s.jpg`,
        expiresAt: soon,
      },
    });
    await p.storyView.createMany({
      data: [
        { storyId: sa.id, viewerId: victim },
        { storyId: sa.id, viewerId: bob },
        { storyId: sv.id, viewerId: alice },
      ],
    });

    // messaging: victim <-> alice (dies), alice <-> bob shares the victim's profile (survives)
    const convVA = await p.conversation.create({
      data: { directKey: `${[victim, alice].sort().join(':')}` },
    });
    await p.conversationParticipant.createMany({
      data: [
        { conversationId: convVA.id, userId: victim },
        { conversationId: convVA.id, userId: alice },
      ],
    });
    await p.message.create({
      data: { conversationId: convVA.id, senderId: victim, body: 'hi alice' },
    });
    await p.message.create({
      data: {
        conversationId: convVA.id,
        senderId: alice,
        type: 'IMAGE',
        mediaKey: `chat/${alice}/from-alice.jpg`,
      },
    });
    const convAB = await p.conversation.create({
      data: { directKey: `${[alice, bob].sort().join(':')}` },
    });
    await p.conversationParticipant.createMany({
      data: [
        { conversationId: convAB.id, userId: alice },
        { conversationId: convAB.id, userId: bob },
      ],
    });
    await p.message.create({
      data: {
        conversationId: convAB.id,
        senderId: alice,
        type: 'SHARED_PROFILE',
        sharedUserId: victim,
        body: 'look at this profile',
      },
    });

    // notifications
    await p.notification.createMany({
      data: [
        {
          userId: alice,
          actorId: victim,
          type: 'NEW_FOLLOWER',
          entityType: 'user',
          entityId: victim,
        },
        { userId: bob, actorId: alice, type: 'VIDEO_LIKE', entityType: 'video', entityId: vv1.id },
        { userId: bob, actorId: alice, type: 'VIDEO_LIKE', entityType: 'video', entityId: av1.id },
        { userId: alice, actorId: bob, type: 'COMMENT', entityType: 'comment', entityId: c3.id },
        { userId: alice, actorId: bob, type: 'COMMENT', entityType: 'comment', entityId: c6.id },
        {
          userId: bob,
          actorId: alice,
          type: 'MESSAGE',
          entityType: 'conversation',
          entityId: convVA.id,
        },
        {
          userId: victim,
          actorId: alice,
          type: 'NEW_FOLLOWER',
          entityType: 'user',
          entityId: alice,
        },
      ],
    });

    // moderation
    const reported = await p.moderationCase.create({
      data: {
        targetType: 'VIDEO',
        targetId: av1.id,
        targetUserId: alice,
        activeKey: `VIDEO:${av1.id}`,
      },
    });
    await p.report.createMany({
      data: [
        {
          caseId: reported.id,
          reporterId: victim,
          targetType: 'VIDEO',
          targetId: av1.id,
          targetUserId: alice,
          reason: 'SPAM',
        },
        {
          caseId: reported.id,
          reporterId: bob,
          targetType: 'VIDEO',
          targetId: av1.id,
          targetUserId: alice,
          reason: 'SPAM',
        },
      ],
    });
    const aboutVictim = await p.moderationCase.create({
      data: {
        targetType: 'USER',
        targetId: victim,
        targetUserId: victim,
        activeKey: `USER:${victim}`,
      },
    });
    await p.report.create({
      data: {
        caseId: aboutVictim.id,
        reporterId: alice,
        targetType: 'USER',
        targetId: victim,
        targetUserId: victim,
        reason: 'HARASSMENT',
      },
    });

    // accounts artefacts
    await p.auditLog.create({
      data: {
        actorId: victim,
        action: 'auth.login',
        ipAddress: '203.0.113.9',
        userAgent: 'victim-phone',
        entityType: 'user',
        entityId: victim,
      },
    });
    await p.deviceToken.create({
      data: { userId: victim, token: 'victim-fcm', platform: 'ANDROID' },
    });
    await p.mediaAsset.create({
      data: {
        ownerId: victim,
        purpose: 'AVATAR',
        key: `avatars/${victim}/a.jpg`,
        mimeType: 'image/jpeg',
      },
    });
    await p.profile.update({
      where: { userId: victim },
      data: { avatarKey: `avatars/${victim}/a.jpg` },
    });

    ctx.storage.seed(`avatars/${victim}/a.jpg`);
    ctx.storage.seed(`covers/${victim}/c.jpg`);
    ctx.storage.seed(`projects/${victim}/p.jpg`);
    ctx.storage.seed(`stories/${victim}/s.jpg`);
    ctx.storage.seed(`videos/${vv1.id}/hls/master.m3u8`);
    ctx.storage.seed(`videos/${vv2.id}/source.mp4`);
    ctx.storage.seed(`chat/${alice}/from-alice.jpg`); // media in a conversation of the victim
    ctx.storage.seed(`avatars/${alice}/a.jpg`);
    ctx.storage.seed(`videos/${av1.id}/hls/master.m3u8`);
    ctx.storage.seed(`stories/${alice}/s.jpg`);

    await syncCounters(ctx);
    return {
      victim,
      alice,
      bob,
      carol,
      videos: { vv1: vv1.id, vv2: vv2.id, av1: av1.id, bv1: bv1.id },
      comments: { c1: c1.id, c3: c3.id, c4: c4.id, c6: c6.id, c7: c7.id, c8: c8.id },
      projects: { pv: pv.id, pa: pa.id },
      stories: { sa: sa.id, sv: sv.id },
      cases: { reported: reported.id, aboutVictim: aboutVictim.id },
      hashtags: { nova: nova.id, solo: solo.id },
    };
  }

  it('removes the account completely, corrects other users’ counters and keeps unrelated data', async () => {
    const w = await seedWorld();
    expect(await counterMismatches(ctx)).toEqual({}); // the fixture itself is consistent
    const before = {
      av1: await ctx.prisma.video.findUniqueOrThrow({ where: { id: w.videos.av1 } }),
      c6: await ctx.prisma.comment.findUniqueOrThrow({ where: { id: w.comments.c6 } }),
      aliceProfile: await ctx.prisma.profile.findUniqueOrThrow({ where: { userId: w.alice } }),
      pa: await ctx.prisma.project.findUniqueOrThrow({ where: { id: w.projects.pa } }),
      sa: await ctx.prisma.story.findUniqueOrThrow({ where: { id: w.stories.sa } }),
    };
    expect(before.av1).toMatchObject({ likesCount: 2, savesCount: 1, commentsCount: 5 });
    expect(before.c6).toMatchObject({ likesCount: 2, repliesCount: 1 });

    const result = await ctx
      .get<MaintenanceService>(MaintenanceService)
      .run(JOBS.DELETE_EXPIRED_ACCOUNTS);
    expect(result).toBeDefined();

    // the user and everything that hung off it is gone
    expect(await ctx.prisma.user.findUnique({ where: { id: w.victim } })).toBeNull();
    expect(await remainingReferences(w.victim)).toEqual([]);
    expect(await ctx.prisma.video.count({ where: { authorId: w.victim } })).toBe(0);
    expect(await ctx.prisma.comment.count({ where: { authorId: w.victim } })).toBe(0);
    expect(await ctx.prisma.message.count({ where: { senderId: w.victim } })).toBe(0);
    expect(
      await ctx.prisma.conversation.count({
        where: { participants: { some: { userId: w.victim } } },
      }),
    ).toBe(0);

    // counters of the survivors
    expect(await counterMismatches(ctx)).toEqual({});
    const after = {
      av1: await ctx.prisma.video.findUniqueOrThrow({ where: { id: w.videos.av1 } }),
      c6: await ctx.prisma.comment.findUniqueOrThrow({ where: { id: w.comments.c6 } }),
      aliceProfile: await ctx.prisma.profile.findUniqueOrThrow({ where: { userId: w.alice } }),
      bobProfile: await ctx.prisma.profile.findUniqueOrThrow({ where: { userId: w.bob } }),
      pa: await ctx.prisma.project.findUniqueOrThrow({ where: { id: w.projects.pa } }),
      sa: await ctx.prisma.story.findUniqueOrThrow({ where: { id: w.stories.sa } }),
      nova: await ctx.prisma.hashtag.findUniqueOrThrow({ where: { id: w.hashtags.nova } }),
      reported: await ctx.prisma.moderationCase.findUniqueOrThrow({
        where: { id: w.cases.reported },
      }),
      bv1: await ctx.prisma.video.findUniqueOrThrow({ where: { id: w.videos.bv1 } }),
    };
    expect(after.av1).toMatchObject({ likesCount: 1, savesCount: 0, commentsCount: 1 }); // only bob's like and c6 remain
    expect(after.c6).toMatchObject({ likesCount: 1, repliesCount: 0 });
    expect(after.aliceProfile.likesReceived).toBe(before.aliceProfile.likesReceived - 1);
    expect(after.aliceProfile.followersCount).toBe(0);
    expect(after.bobProfile).toMatchObject({ followersCount: 1, followingCount: 0 }); // alice still follows bob
    expect(after.pa.likesCount).toBe(1);
    expect(after.sa.viewsCount).toBe(1);
    expect(after.nova.videosCount).toBe(1); // only alice's video keeps the tag
    expect(after.reported.reportsCount).toBe(1);
    expect(after.bv1.likesCount).toBe(0);
    expect(await ctx.prisma.hashtag.count({ where: { id: w.hashtags.solo } })).toBe(1); // tags are shared rows, they stay

    // unrelated data survives
    for (const id of [w.alice, w.bob, w.carol]) {
      expect(await ctx.prisma.user.findUnique({ where: { id } })).not.toBeNull();
    }
    expect(
      await ctx.prisma.video.count({ where: { id: { in: [w.videos.av1, w.videos.bv1] } } }),
    ).toBe(2);
    expect(await ctx.prisma.comment.findUnique({ where: { id: w.comments.c6 } })).not.toBeNull();
    expect(
      await ctx.prisma.follow.count({ where: { followerId: w.alice, followingId: w.bob } }),
    ).toBe(1);
    expect(await ctx.prisma.conversation.count()).toBe(1); // alice <-> bob survives
    const shared = await ctx.prisma.message.findFirstOrThrow({ where: { type: 'SHARED_PROFILE' } });
    expect(shared.sharedUserId).toBeNull();
    expect(shared.body).toBe('look at this profile');
    expect(await ctx.prisma.followRequest.count()).toBe(0);

    // loose notifications about the victim's content are removed, unrelated ones are kept
    const notifications = await ctx.prisma.notification.findMany({
      select: { entityType: true, entityId: true },
    });
    expect(notifications).toEqual(
      expect.arrayContaining([
        { entityType: 'video', entityId: w.videos.av1 },
        { entityType: 'comment', entityId: w.comments.c6 },
      ]),
    );
    expect(notifications).toHaveLength(2);

    // moderation: the case about the victim is closed and detached, the reports of the victim are gone
    const closed = await ctx.prisma.moderationCase.findUniqueOrThrow({
      where: { id: w.cases.aboutVictim },
    });
    expect(closed).toMatchObject({
      status: 'RESOLVED',
      resolution: 'NO_ACTION',
      activeKey: null,
      targetUserId: null,
    });
    expect(await ctx.prisma.report.count({ where: { caseId: w.cases.reported } })).toBe(1);

    // audit: kept for accountability, anonymised, plus the purge record
    const logs = await ctx.prisma.auditLog.findMany({
      where: { OR: [{ action: 'auth.login' }, { action: 'account.purged' }] },
    });
    const login = logs.find((l) => l.action === 'auth.login');
    expect(login).toMatchObject({ actorId: null, ipAddress: null, userAgent: null });
    const purged = logs.find((l) => l.action === 'account.purged');
    expect(purged).toMatchObject({ entityId: w.victim, entityType: 'user' });
    expect(purged?.metadata).toMatchObject({ outcome: 'deleted' });

    // storage: everything under the user's prefixes and in their conversations is deleted, the rest stays
    expect(ctx.storage.keys().sort()).toEqual(
      [
        `avatars/${w.alice}/a.jpg`,
        `videos/${w.videos.av1}/hls/master.m3u8`,
        `stories/${w.alice}/s.jpg`,
      ].sort(),
    );

    // the account cannot be used or registered over by accident
    await ctx.http
      .post('/api/v1/auth/login')
      .send({ identifier: 'victim', password: 'Correct-horse-1' })
      .expect(401);
    const re = await ctx.http
      .post('/api/v1/auth/register')
      .send({ email: 'victim@example.com', username: 'victim', password: 'Correct-horse-1' })
      .expect(201);
    expect(re.body.user.id).not.toBe(w.victim);
  });

  it('only purges accounts whose grace period is over, and is idempotent', async () => {
    const due = await createUser(ctx, {
      username: 'due',
      status: 'PENDING_DELETION',
      deletionScheduledAt: new Date(Date.now() - 1000),
    });
    const waiting = await createUser(ctx, {
      username: 'waiting',
      status: 'PENDING_DELETION',
      deletionScheduledAt: new Date(Date.now() + DAY),
    });
    const active = await createUser(ctx, { username: 'active' });

    const results = await purger.purgeDue();
    expect(results.map((r) => [r.userId, r.outcome])).toEqual([[due.user.id, 'deleted']]);
    expect(
      await ctx.prisma.user.count({ where: { id: { in: [waiting.user.id, active.user.id] } } }),
    ).toBe(2);

    expect(await purger.purgeDue()).toEqual([]);
    expect((await purger.purge(due.user.id)).outcome).toBe('skipped');
    expect((await purger.purge(waiting.user.id)).outcome).toBe('skipped'); // not due and not forced
    expect((await purger.purge(waiting.user.id, { force: true })).outcome).toBe('deleted');
    expect(await ctx.prisma.auditLog.count({ where: { action: 'account.purged' } })).toBe(2);
  });

  it('anonymises behavioural analytics instead of keeping a link to the purged person', async () => {
    const victim = await createUser(ctx, { username: 'gone' });
    const other = await createUser(ctx, { username: 'stays' });
    const base = { platform: 'server', occurredAt: new Date(), schemaVersion: 1 };
    await ctx.prisma.analyticsEvent.createMany({
      data: [
        { ...base, id: randomUUID(), type: 'like_created', userId: victim.user.id, sessionId: 's' },
        {
          ...base,
          id: randomUUID(),
          type: 'follow_created',
          userId: other.user.id,
          properties: { targetUserId: victim.user.id },
        },
        { ...base, id: randomUUID(), type: 'like_created', userId: other.user.id },
      ],
    });

    expect((await purger.purge(victim.user.id, { force: true })).outcome).toBe('deleted');
    const rows = await ctx.prisma.analyticsEvent.findMany({ orderBy: { type: 'asc' } });
    expect(rows).toHaveLength(3); // aggregates stay correct
    expect(rows.filter((r) => r.userId === victim.user.id)).toHaveLength(0);
    expect(rows.find((r) => r.type === 'follow_created')?.properties).toEqual({});
    expect(rows.filter((r) => r.userId === null).map((r) => r.sessionId)).toEqual([null]);
  });

  it('handles concurrent runs for one account safely', async () => {
    const w = await seedWorld();
    const results = await Promise.all([
      purger.purge(w.victim),
      purger.purge(w.victim),
      purger.purge(w.victim),
    ]);
    expect(results.filter((r) => r.outcome === 'deleted')).toHaveLength(1);
    expect(await counterMismatches(ctx)).toEqual({});
    expect(await ctx.prisma.auditLog.count({ where: { action: 'account.purged' } })).toBe(1);
  });

  it('is atomic: a failure in the middle leaves the account and every counter untouched', async () => {
    const w = await seedWorld();
    // make the final DELETE fail after the counters were already adjusted
    await ctx.prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION nova_test_block_user_delete() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'blocked by test'; END; $$ LANGUAGE plpgsql`);
    await ctx.prisma.$executeRawUnsafe(
      `CREATE TRIGGER nova_test_block BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION nova_test_block_user_delete()`,
    );
    try {
      await expect(purger.purge(w.victim)).rejects.toThrow();
    } finally {
      await ctx.prisma.$executeRawUnsafe(`DROP TRIGGER nova_test_block ON users`);
      await ctx.prisma.$executeRawUnsafe(`DROP FUNCTION nova_test_block_user_delete()`);
    }
    expect(await ctx.prisma.user.count({ where: { id: w.victim } })).toBe(1);
    expect(await counterMismatches(ctx)).toEqual({});
    expect(await ctx.prisma.video.count({ where: { authorId: w.victim } })).toBe(2);
    expect(ctx.storage.deletedPrefixes).toEqual([]); // storage is only touched after the commit
    // and a retry works
    expect((await purger.purge(w.victim)).outcome).toBe('deleted');
    expect(await counterMismatches(ctx)).toEqual({});
  });

  it('keeps an anonymised tombstone when staff history still references the account', async () => {
    const moderator = await createUser(ctx, {
      username: 'mod',
      email: 'mod@example.com',
      role: 'MODERATOR',
      status: 'PENDING_DELETION',
      deletionScheduledAt: new Date(Date.now() - 1000),
      bio: 'secret bio',
    });
    const offender = await createUser(ctx, { username: 'offender' });
    const target = await ctx.prisma.moderationCase.create({
      data: { targetType: 'USER', targetId: offender.user.id, targetUserId: offender.user.id },
    });
    const action = await ctx.prisma.moderationAction.create({
      data: {
        caseId: target.id,
        moderatorId: moderator.user.id,
        action: 'WARN_USER',
        targetUserId: offender.user.id,
        reason: 'be nice',
      },
    });
    await ctx.prisma.moderationNote.create({
      data: { caseId: target.id, authorId: moderator.user.id, body: 'note' },
    });
    await ctx.prisma.deviceToken.create({
      data: { userId: moderator.user.id, token: 'mod-fcm', platform: 'IOS' },
    });
    await ctx.prisma.refreshToken.create({
      data: {
        userId: moderator.user.id,
        tokenHash: 'h'.repeat(64),
        familyId: '00000000-0000-4000-8000-000000000001',
        expiresAt: new Date(Date.now() + DAY),
      },
    });

    const result = await purger.purge(moderator.user.id);
    expect(result.outcome).toBe('tombstoned');

    const row = await ctx.prisma.user.findUniqueOrThrow({
      where: { id: moderator.user.id },
      include: { profile: true, settings: true },
    });
    expect(row).toMatchObject({
      status: 'DELETED',
      role: 'USER',
      passwordHash: '!',
      isPrivate: true,
      deletionScheduledAt: null,
      profile: null,
      settings: null,
    });
    expect(row.email).toBe(`deleted-${moderator.user.id}@deleted.invalid`);
    expect(row.username).toMatch(/^deleted_[0-9a-f]{16}$/);
    expect(JSON.stringify(row)).not.toMatch(/mod@example\.com|secret bio/);
    expect(await ctx.prisma.deviceToken.count()).toBe(0);
    expect(await ctx.prisma.refreshToken.count()).toBe(0);
    // the moderation history keeps its ids
    const kept = await ctx.prisma.moderationAction.findUniqueOrThrow({ where: { id: action.id } });
    expect(kept.moderatorId).toBe(moderator.user.id);
    expect(await ctx.prisma.moderationNote.count()).toBe(1);
    const log = await ctx.prisma.auditLog.findFirstOrThrow({ where: { action: 'account.purged' } });
    expect(log.metadata).toMatchObject({
      outcome: 'tombstoned',
      retainedBy: expect.arrayContaining(['moderation_actions.moderatorId']),
    });

    // the tombstone can never authenticate, is invisible to the guard, and frees the e-mail address
    await ctx.http
      .post('/api/v1/auth/login')
      .send({ identifier: 'mod@example.com', password: 'Correct-horse-1' })
      .expect(401);
    await ctx.http
      .post('/api/v1/auth/login')
      .send({ identifier: row.username, password: '!' })
      .expect(401);
    await ctx.http
      .post('/api/v1/auth/register')
      .send({ email: 'mod@example.com', username: 'mod.new', password: 'Correct-horse-1' })
      .expect(201);
    expect((await purger.purge(moderator.user.id)).outcome).toBe('skipped');
  });

  it('cleans up storage best-effort: failures are counted but never block the purge', async () => {
    const w = await seedWorld();
    ctx.storage.failDeletes = true;
    const result = await purger.purge(w.victim);
    expect(result.outcome).toBe('deleted');
    expect(result.storage?.failures).toBeGreaterThan(0);
    expect(await ctx.prisma.user.count({ where: { id: w.victim } })).toBe(0);
    expect(await counterMismatches(ctx)).toEqual({});
  });

  it('end to end: delete request → still recoverable by login → purged after the grace period', async () => {
    const me = await createLoggedInUser(ctx, { username: 'ada', email: 'ada@example.com' });
    const bystander = await createUser(ctx, { username: 'bystander' });
    const video = await ctx.prisma.video.create({
      data: {
        authorId: bystander.user.id,
        caption: 'x',
        publishedAt: new Date(),
        processingStatus: 'READY',
      },
    });
    await auth(ctx.http.post(`/api/v1/me/delete`), me.accessToken)
      .send({ password: me.password })
      .expect(202);
    await ctx.prisma.videoLike.create({ data: { userId: me.user.id, videoId: video.id } });
    await syncCounters(ctx);

    // nothing is purged inside the grace period; signing in recovers the account
    await purger.purgeDue();
    expect(await ctx.prisma.user.count({ where: { id: me.user.id } })).toBe(1);
    await login(ctx, 'ada');
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.user.id } })).status).toBe(
      'ACTIVE',
    );
    await auth(ctx.http.post('/api/v1/me/delete'), (await login(ctx, 'ada')).accessToken)
      .send({ password: me.password })
      .expect(202);

    // time passes
    await ctx.prisma.user.update({
      where: { id: me.user.id },
      data: { deletionScheduledAt: new Date(Date.now() - 1000) },
    });
    await ctx.get<MaintenanceService>(MaintenanceService).run(JOBS.DELETE_EXPIRED_ACCOUNTS);
    expect(await ctx.prisma.user.count({ where: { id: me.user.id } })).toBe(0);
    expect((await ctx.prisma.video.findUniqueOrThrow({ where: { id: video.id } })).likesCount).toBe(
      0,
    );
    expect(await counterMismatches(ctx)).toEqual({});
    await ctx.http
      .post('/api/v1/auth/login')
      .send({ identifier: 'ada', password: me.password })
      .expect(401);
  });

  it('prunes long-expired refresh and one-time tokens in the same job', async () => {
    const u = await createUser(ctx);
    const stale = new Date(Date.now() - 3 * DAY);
    await ctx.prisma.refreshToken.createMany({
      data: [
        {
          userId: u.user.id,
          tokenHash: 'a'.repeat(64),
          familyId: '00000000-0000-4000-8000-0000000000aa',
          expiresAt: stale,
        },
        {
          userId: u.user.id,
          tokenHash: 'b'.repeat(64),
          familyId: '00000000-0000-4000-8000-0000000000bb',
          expiresAt: new Date(Date.now() + DAY),
        },
      ],
    });
    await ctx.prisma.authToken.createMany({
      data: [
        { userId: u.user.id, tokenHash: 'c'.repeat(64), type: 'PASSWORD_RESET', expiresAt: stale },
        {
          userId: u.user.id,
          tokenHash: 'd'.repeat(64),
          type: 'PASSWORD_RESET',
          expiresAt: new Date(Date.now() + DAY),
        },
      ],
    });
    await ctx.get<MaintenanceService>(MaintenanceService).run(JOBS.DELETE_EXPIRED_ACCOUNTS);
    expect((await ctx.prisma.refreshToken.findMany()).map((t) => t.tokenHash)).toEqual([
      'b'.repeat(64),
    ]);
    expect((await ctx.prisma.authToken.findMany()).map((t) => t.tokenHash)).toEqual([
      'd'.repeat(64),
    ]);
  });
});
