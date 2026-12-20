import { ProcessingStatus, StoryMediaType } from '../src/generated/prisma/client';
import { counterMismatches } from './helpers/counters';
import { INTERNAL_TOKEN } from './helpers/b1-app';
import { as, createVideo } from './helpers/b4';
import { createB2App, type B2App } from './helpers/b2-app';
import { createLoggedInUser } from './helpers/factories';
import { connect, listen, sleep } from './helpers/realtime';
import { resetDb } from './helpers/test-app';

/** Cross-module wiring: the real notification, report, video-view and realtime ports working together. */
describe('Integration flows (e2e)', () => {
  let ctx: B2App;
  beforeAll(async () => {
    ctx = await createB2App();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    ctx.notifications.length = 0;
  });

  const mk = (options: Parameters<typeof createLoggedInUser>[1] = {}) =>
    createLoggedInUser(ctx, options);
  const inbox = async (userId: string) =>
    (
      await ctx.prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((n) => ({ type: n.type, actorId: n.actorId, entityId: n.entityId }));

  it('delivers follow, request, accept, like, comment, reply, mention and project-like notifications', async () => {
    const owner = await mk();
    const fan = await mk();
    const secret = await mk({ isPrivate: true });
    const video = await createVideo(ctx, owner.user.id);
    const project = await ctx.prisma.project.create({
      data: { ownerId: owner.user.id, name: 'Portfolio' },
    });

    await as(ctx, fan).post(`/users/${owner.user.id}/follow`).expect(200);
    await as(ctx, owner).post(`/users/${secret.user.id}/follow`).expect(200);
    const request = await ctx.prisma.followRequest.findFirstOrThrow({
      where: { targetId: secret.user.id },
    });
    await as(ctx, secret).post(`/follow-requests/${request.id}/accept`).expect(204);
    await as(ctx, fan).post(`/videos/${video.id}/like`).expect(200);
    const top = await as(ctx, fan)
      .post(`/videos/${video.id}/comments`, { body: `great @${secret.user.username}` })
      .expect(201);
    await as(ctx, owner)
      .post(`/videos/${video.id}/comments`, { body: 'thanks', parentId: top.body.id })
      .expect(201);
    await as(ctx, fan).post(`/projects/${project.id}/like`).expect(200);

    expect((await inbox(owner.user.id)).map((n) => n.type)).toEqual([
      'NEW_FOLLOWER',
      'FOLLOW_REQUEST_ACCEPTED',
      'VIDEO_LIKE',
      'COMMENT',
      'PROJECT_LIKE',
    ]);
    expect((await inbox(secret.user.id)).map((n) => n.type)).toEqual(['FOLLOW_REQUEST', 'MENTION']);
    expect((await inbox(fan.user.id)).map((n) => n.type)).toEqual(['COMMENT_REPLY']);
    const listed = await as(ctx, owner).get('/notifications').expect(200);
    expect(listed.body.items).toHaveLength(5);
    expect(await as(ctx, owner).get('/notifications/unread-count').expect(200)).toMatchObject({
      body: { count: 5 },
    });
  });

  it('private → public accepts pending requests with the locked follow logic and notifies requesters', async () => {
    const target = await mk({ isPrivate: true });
    const requesters = [await mk(), await mk(), await mk()];
    const blocker = await mk();
    await ctx.prisma.block.create({
      data: { blockerId: target.user.id, blockedId: blocker.user.id },
    });
    for (const r of [...requesters, blocker]) {
      await ctx.prisma.followRequest.create({
        data: { requesterId: r.user.id, targetId: target.user.id },
      });
    }
    await as(ctx, target).patch('/me/privacy', { isPrivate: false }).expect(200);

    const followers = await ctx.prisma.follow.findMany({ where: { followingId: target.user.id } });
    expect(followers.map((f) => f.followerId).sort()).toEqual(
      requesters.map((r) => r.user.id).sort(),
    );
    expect(
      await ctx.prisma.followRequest.count({
        where: { targetId: target.user.id, status: 'CANCELED' },
      }),
    ).toBe(1);
    expect(await counterMismatches(ctx)).toEqual({});
    for (const r of requesters) {
      expect(await inbox(r.user.id)).toEqual([
        { type: 'FOLLOW_REQUEST_ACCEPTED', actorId: target.user.id, entityId: target.user.id },
      ]);
    }
    expect(await inbox(blocker.user.id)).toEqual([]);
    // idempotent: flipping again changes nothing
    await as(ctx, target).patch('/me/privacy', { isPrivate: false }).expect(200);
    expect(await ctx.prisma.follow.count({ where: { followingId: target.user.id } })).toBe(3);
  });

  it('notifies followers when a video is published, honouring blocks and preferences', async () => {
    const author = await mk();
    const loud = await mk();
    const quiet = await mk();
    const blocked = await mk();
    for (const f of [loud, quiet, blocked]) {
      await ctx.prisma.follow.create({
        data: { followerId: f.user.id, followingId: author.user.id },
      });
    }
    await ctx.prisma.profile.update({
      where: { userId: author.user.id },
      data: { followersCount: 3 },
    });
    await ctx.prisma.block.create({
      data: { blockerId: blocked.user.id, blockedId: author.user.id },
    });
    await ctx.prisma.userSettings.update({
      where: { userId: quiet.user.id },
      data: { notificationPrefs: { followers: { inApp: false, push: false } } },
    });
    const video = await createVideo(ctx, author.user.id, { published: false });

    await as(ctx, author).post(`/videos/${video.id}/publish`).expect(200);
    await sleep(500);
    expect(await inbox(loud.user.id)).toEqual([
      { type: 'VIDEO_PUBLISHED', actorId: author.user.id, entityId: video.id },
    ]);
    expect(await inbox(quiet.user.id)).toEqual([]);
    expect(await inbox(blocked.user.id)).toEqual([]);
    expect(await inbox(author.user.id)).toEqual([]);

    // publishing again is idempotent and a private video notifies nobody
    await as(ctx, author).post(`/videos/${video.id}/publish`).expect(200);
    const hidden = await createVideo(ctx, author.user.id, { published: false });
    await ctx.prisma.video.update({ where: { id: hidden.id }, data: { visibility: 'PRIVATE' } });
    await as(ctx, author).post(`/videos/${hidden.id}/publish`).expect(200);
    await sleep(300);
    expect(await inbox(loud.user.id)).toHaveLength(1);
  });

  it('ban disconnects live sockets, kills sessions and still delivers the moderation notice', async () => {
    const admin = await mk({ role: 'SUPER_ADMIN' });
    const victim = await mk();
    const url = await listen(ctx);
    const socket = await connect(url, victim.accessToken);
    const closed = new Promise<string>((resolve) => socket.socket.once('disconnect', resolve));

    await as(ctx, admin)
      .post(`/admin/users/${victim.user.id}/ban`, { reason: 'spam network' })
      .expect(200);
    await expect(Promise.race([closed, sleep(4000).then(() => 'still-connected')])).resolves.toBe(
      'io server disconnect',
    );
    await as(ctx, victim).get('/me').expect(401);
    expect(await inbox(victim.user.id)).toEqual([expect.objectContaining({ type: 'MODERATION' })]);
    socket.close();

    await as(ctx, admin).post(`/admin/users/${victim.user.id}/restore`, {}).expect(200);
  });

  it('moderation removal and restore keep hashtag and profile video counters consistent', async () => {
    const admin = await mk({ role: 'ADMIN' });
    const author = await mk();
    const video = await as(ctx, author)
      .post('/videos', {
        fileName: 'a.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 1000,
        caption: 'hello #nova #bytes',
      })
      .expect(201);
    const id = video.body.video.id as string;
    await ctx.prisma.video.update({
      where: { id },
      data: { processingStatus: ProcessingStatus.READY, hlsMasterKey: 'x', mp4Key: 'y' },
    });
    await as(ctx, author).post(`/videos/${id}/publish`).expect(200);
    const counts = async () => ({
      profile: (await ctx.prisma.profile.findUniqueOrThrow({ where: { userId: author.user.id } }))
        .videosCount,
      tags: (await ctx.prisma.hashtag.findMany({ orderBy: { tag: 'asc' } })).map(
        (h) => h.videosCount,
      ),
    });
    expect(await counts()).toEqual({ profile: 1, tags: [1, 1] });

    await as(ctx, admin)
      .post(`/admin/videos/${id}/remove`, { reason: 'violates rules' })
      .expect(200);
    expect(await counts()).toEqual({ profile: 0, tags: [0, 0] });
    await as(ctx, admin).post(`/admin/videos/${id}/remove`, { reason: 'again please' }).expect(200);
    expect(await counts()).toEqual({ profile: 0, tags: [0, 0] });
    await as(ctx, author).delete(`/videos/${id}`).expect(404);
    expect(await counts()).toEqual({ profile: 0, tags: [0, 0] });
    expect(await counterMismatches(ctx, { videosCount: true })).toEqual({});

    const second = await createVideo(ctx, author.user.id, { hashtags: ['nova'] });
    await ctx.prisma.profile.update({
      where: { userId: author.user.id },
      data: { videosCount: 1 },
    });
    await as(ctx, admin)
      .post(`/admin/videos/${second.id}/remove`, { reason: 'violates rules' })
      .expect(200);
    await as(ctx, admin).post(`/admin/videos/${second.id}/restore`).expect(200);
    expect(await counterMismatches(ctx, { videosCount: true })).toEqual({});
    expect((await counts()).profile).toBe(1);
  });

  it('stores the story worker result through StoriesService (stale results are ignored)', async () => {
    const author = await mk();
    const story = await ctx.prisma.story.create({
      data: {
        authorId: author.user.id,
        mediaType: StoryMediaType.VIDEO,
        mediaKey: 'stories/raw.mp4',
        processingStatus: ProcessingStatus.PROCESSING,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    const post = (body: Record<string, unknown>) =>
      ctx.http
        .post(`/api/v1/internal/stories/${story.id}/processing-result`)
        .set('X-Internal-Token', INTERNAL_TOKEN)
        .send(body);
    const ready = { status: 'READY', mediaKey: 'stories/ok.mp4', durationMs: 4000 };
    expect((await post(ready).expect(200)).body).toEqual({ outcome: 'applied' });
    expect((await post(ready).expect(200)).body).toEqual({ outcome: 'ignored' });
    expect((await post({ status: 'FAILED' }).expect(200)).body).toEqual({ outcome: 'ignored' });
    expect(await ctx.prisma.story.findUniqueOrThrow({ where: { id: story.id } })).toMatchObject({
      processingStatus: 'READY',
      mediaKey: 'stories/ok.mp4',
      durationMs: 4000,
    });
  });

  it('database CHECK constraints reject negative counters', async () => {
    const user = await mk();
    await expect(
      ctx.prisma.profile.update({ where: { userId: user.user.id }, data: { videosCount: -1 } }),
    ).rejects.toThrow(/check|constraint/i);
    await ctx.prisma.hashtag.create({ data: { tag: 'x', videosCount: 0 } });
    await expect(
      ctx.prisma.hashtag.update({ where: { tag: 'x' }, data: { videosCount: -5 } }),
    ).rejects.toThrow(/check|constraint/i);
  });
});
