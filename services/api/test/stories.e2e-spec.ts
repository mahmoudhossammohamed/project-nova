import { randomUUID } from 'node:crypto';
import { APP_SETTING_KEYS } from '@nova/shared-contracts';
import { MediaAssetStatus, MediaPurpose } from '../src/generated/prisma/client';
import { QueuesService } from '../src/common/queues';
import { AppSettingsService } from '../src/common/settings';
import { ExpireStoriesTask } from '../src/modules/stories/tasks/expire-stories.task';
import { StoriesService } from '../src/modules/stories/stories.service';
import { auth, createLoggedInUser } from './helpers/factories';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const API = '/api/v1';

describe('Stories (e2e)', () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
    await ctx
      .get<AppSettingsService>(AppSettingsService)
      .set(APP_SETTING_KEYS.STORIES_ENABLED, true, null);
  });

  const mk = (options: Parameters<typeof createLoggedInUser>[1] = {}) =>
    createLoggedInUser(ctx, options);
  type U = Awaited<ReturnType<typeof mk>>;

  const upload = (
    owner: U,
    mimeType = 'image/jpeg',
    status: MediaAssetStatus = MediaAssetStatus.UPLOADED,
  ) =>
    ctx.prisma.mediaAsset.create({
      data: {
        ownerId: owner.user.id,
        purpose: MediaPurpose.STORY_MEDIA,
        key: `stories/${owner.user.id}/${randomUUID()}.${mimeType.startsWith('video') ? 'mp4' : 'jpg'}`,
        mimeType,
        sizeBytes: 10,
        status,
      },
    });
  const publish = async (
    owner: U,
    body: Record<string, unknown> = {},
    { ready = true } = {},
  ): Promise<{ id: string; [k: string]: unknown }> => {
    const asset = await upload(owner);
    const res = await auth(
      ctx.http.post(`${API}/stories`).send({ uploadId: asset.id, mediaType: 'IMAGE', ...body }),
      owner.accessToken,
    ).expect(201);
    if (ready) {
      await ctx.get<StoriesService>(StoriesService).applyProcessingResult(res.body.id, {
        status: 'READY',
        mediaKey: asset.key,
        thumbnailKey: `${asset.key}.thumb.jpg`,
      });
    }
    return res.body;
  };
  const follow = (follower: U, followee: U) =>
    ctx.prisma.follow.create({
      data: { followerId: follower.user.id, followingId: followee.user.id },
    });
  const feed = async (viewer: U) =>
    (await auth(ctx.http.get(`${API}/stories/feed`), viewer.accessToken).expect(200))
      .body as Array<{
      user: { id: string };
      hasUnseen: boolean;
      stories: Array<{ id: string; viewer: { seen: boolean }; viewsCount?: number }>;
    }>;

  it('publishes a story: claims the upload, sets a 24 h expiry and enqueues processing', async () => {
    const a = await mk();
    const asset = await upload(a);
    const res = await auth(
      ctx.http
        .post(`${API}/stories`)
        .send({ uploadId: asset.id, mediaType: 'IMAGE', caption: ' hi ' }),
      a.accessToken,
    ).expect(201);
    expect(res.body).toMatchObject({
      mediaType: 'IMAGE',
      caption: 'hi',
      visibility: 'FOLLOWERS',
      viewsCount: 0,
      processingStatus: 'PROCESSING',
      viewer: { seen: true },
    });
    const ttl = new Date(res.body.expiresAt).getTime() - new Date(res.body.createdAt).getTime();
    expect(ttl).toBeGreaterThan(23.9 * 3600_000);
    expect(ttl).toBeLessThanOrEqual(24 * 3600_000 + 5000);
    expect(
      (await ctx.prisma.mediaAsset.findUniqueOrThrow({ where: { id: asset.id } })).claimedAt,
    ).not.toBeNull();
    const job = await ctx
      .get<QueuesService>(QueuesService)
      .queue('story-processing')
      .getJob(`story-${res.body.id}`);
    expect(job?.data).toMatchObject({ storyId: res.body.id, mediaType: 'IMAGE' });
  });

  it('rejects wrong media types, foreign, incomplete and unknown uploads', async () => {
    const a = await mk();
    const b = await mk();
    const video = await upload(a, 'video/mp4');
    const post = (token: string, body: Record<string, unknown>) =>
      auth(ctx.http.post(`${API}/stories`).send(body), token);
    await post(a.accessToken, { uploadId: video.id, mediaType: 'IMAGE' }).expect(400);
    await post(b.accessToken, { uploadId: video.id, mediaType: 'VIDEO' }).expect(404);
    const pending = await upload(a, 'image/jpeg', MediaAssetStatus.PENDING);
    await post(a.accessToken, { uploadId: pending.id, mediaType: 'IMAGE' }).expect(409);
    await post(a.accessToken, { uploadId: randomUUID(), mediaType: 'IMAGE' }).expect(404);
    await post(a.accessToken, { uploadId: video.id, mediaType: 'GIF' }).expect(400);
    await ctx.http.post(`${API}/stories`).send({}).expect(401);
  });

  it('shows stories by privacy: PUBLIC, FOLLOWERS, PRIVATE, blocks, pending processing', async () => {
    const author = await mk();
    const follower = await mk();
    const stranger = await mk();
    const blocked = await mk();
    await follow(follower, author);
    await follow(blocked, author);
    await ctx.prisma.block.create({
      data: { blockerId: author.user.id, blockedId: blocked.user.id },
    });
    const pub = await publish(author, { visibility: 'PUBLIC' });
    const fol = await publish(author, { visibility: 'FOLLOWERS' });
    const priv = await publish(author, { visibility: 'PRIVATE' });
    const pending = await publish(author, { visibility: 'PUBLIC' }, { ready: false });

    const ids = async (viewer: U) =>
      (
        await auth(
          ctx.http.get(`${API}/users/${author.user.id}/stories`),
          viewer.accessToken,
        ).expect(200)
      ).body.map((s: { id: string }) => s.id);
    expect(await ids(author)).toEqual([pub.id, fol.id, priv.id, pending.id]);
    expect(await ids(follower)).toEqual([pub.id, fol.id]);
    expect(await ids(stranger)).toEqual([pub.id]);
    expect(await ids(blocked)).toEqual([]);

    expect((await feed(follower))[0].stories.map((s) => s.id)).toEqual([pub.id, fol.id]);
    expect(await feed(stranger)).toEqual([]);
    expect((await feed(follower))[0].stories[0]).not.toHaveProperty('viewsCount');
    await auth(ctx.http.post(`${API}/stories/${priv.id}/view`), follower.accessToken).expect(404);
    await auth(ctx.http.post(`${API}/stories/${fol.id}/view`), stranger.accessToken).expect(404);
  });

  it('hides stories of private accounts from non-followers even when PUBLIC', async () => {
    const author = await mk({ isPrivate: true });
    const stranger = await mk();
    const story = await publish(author, { visibility: 'PUBLIC' });
    const res = await auth(
      ctx.http.get(`${API}/users/${author.user.id}/stories`),
      stranger.accessToken,
    ).expect(200);
    expect(res.body).toEqual([]);
    await auth(ctx.http.post(`${API}/stories/${story.id}/view`), stranger.accessToken).expect(404);
  });

  it('feed: my group first, then unseen groups first; views are idempotent and owner-only listed', async () => {
    const me = await mk();
    const a = await mk();
    const b = await mk();
    await follow(me, a);
    await follow(me, b);
    const mine = await publish(me);
    const sa = await publish(a);
    const sb = await publish(b);

    let groups = await feed(me);
    expect(groups[0].user.id).toBe(me.user.id);
    expect(groups.map((g) => g.user.id).sort()).toEqual([me.user.id, a.user.id, b.user.id].sort());
    expect(groups.find((g) => g.user.id === a.user.id)!.hasUnseen).toBe(true);

    for (let i = 0; i < 3; i++) {
      await auth(ctx.http.post(`${API}/stories/${sa.id}/view`), me.accessToken).expect(204);
    }
    await auth(ctx.http.post(`${API}/stories/${mine.id}/view`), me.accessToken).expect(204);
    groups = await feed(me);
    expect(groups.map((g) => g.user.id)).toEqual([me.user.id, b.user.id, a.user.id]);
    expect(groups[2].hasUnseen).toBe(false);
    expect(groups[2].stories[0].viewer.seen).toBe(true);
    expect(sb.id).toBeDefined();

    expect((await ctx.prisma.story.findUniqueOrThrow({ where: { id: sa.id } })).viewsCount).toBe(1);
    expect((await ctx.prisma.story.findUniqueOrThrow({ where: { id: mine.id } })).viewsCount).toBe(
      0,
    );

    await Promise.all(
      Array.from({ length: 4 }, () =>
        auth(ctx.http.post(`${API}/stories/${sb.id}/view`), me.accessToken).expect(204),
      ),
    );
    expect((await ctx.prisma.story.findUniqueOrThrow({ where: { id: sb.id } })).viewsCount).toBe(1);

    const viewers = await auth(
      ctx.http.get(`${API}/stories/${sa.id}/viewers`),
      a.accessToken,
    ).expect(200);
    expect(viewers.body.items).toHaveLength(1);
    expect(viewers.body.items[0].user.id).toBe(me.user.id);
    expect(viewers.body.items[0].viewedAt).toBeDefined();
    await auth(ctx.http.get(`${API}/stories/${sa.id}/viewers`), me.accessToken).expect(404);
    expect(
      (await auth(ctx.http.get(`${API}/users/${a.user.id}/stories`), a.accessToken)).body[0]
        .viewsCount,
    ).toBe(1);
  });

  it('deletes my story (and its media) but nobody else’s; reports need visibility', async () => {
    const a = await mk();
    const b = await mk();
    await follow(b, a);
    const story = await publish(a);
    await auth(ctx.http.delete(`${API}/stories/${story.id}`), b.accessToken).expect(404);
    const reported = await auth(
      ctx.http.post(`${API}/stories/${story.id}/report`).send({ reason: 'SPAM' }),
      b.accessToken,
    ).expect(201);
    expect(reported.body.id).toBeDefined();
    await auth(
      ctx.http.post(`${API}/stories/${story.id}/report`).send({ reason: 'SPAM' }),
      a.accessToken,
    ).expect(400);
    const row = await ctx.prisma.story.findUniqueOrThrow({ where: { id: story.id } });
    await auth(ctx.http.delete(`${API}/stories/${story.id}`), a.accessToken).expect(204);
    expect(await ctx.prisma.story.count()).toBe(0);
    expect(await ctx.prisma.mediaAsset.count({ where: { key: row.mediaKey } })).toBe(0);
    await auth(ctx.http.delete(`${API}/stories/${story.id}`), a.accessToken).expect(404);
  });

  it('expires stories after 24 h: hidden immediately and removed (rows + media) by the task', async () => {
    const a = await mk();
    const b = await mk();
    await follow(b, a);
    const old = await publish(a, { visibility: 'PUBLIC' });
    const fresh = await publish(a, { visibility: 'PUBLIC' });
    await ctx.prisma.story.update({
      where: { id: old.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await feed(b))[0].stories.map((s) => s.id)).toEqual([fresh.id]);
    await auth(ctx.http.post(`${API}/stories/${old.id}/view`), b.accessToken).expect(404);

    const oldRow = await ctx.prisma.story.findUniqueOrThrow({ where: { id: old.id } });
    const result = await ctx.get<ExpireStoriesTask>(ExpireStoriesTask).run();
    expect(result).toEqual({ deleted: 1 });
    expect((await ctx.prisma.story.findMany()).map((s) => s.id)).toEqual([fresh.id]);
    expect(await ctx.prisma.mediaAsset.count({ where: { key: oldRow.mediaKey } })).toBe(0);
  });

  it('applies processing results and ignores stale ones', async () => {
    const a = await mk();
    const story = await publish(a, {}, { ready: false });
    const service = ctx.get<StoriesService>(StoriesService);
    await expect(
      service.applyProcessingResult(randomUUID(), { status: 'FAILED' }),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      await service.applyProcessingResult(story.id, {
        status: 'READY',
        mediaKey: 'stories/x/final.mp4',
        durationMs: 4000,
      }),
    ).toBe(true);
    const row = await ctx.prisma.story.findUniqueOrThrow({ where: { id: story.id } });
    expect(row).toMatchObject({
      processingStatus: 'READY',
      mediaKey: 'stories/x/final.mp4',
      durationMs: 4000,
    });
    expect(await service.applyProcessingResult(story.id, { status: 'FAILED' })).toBe(false);
  });

  it('answers 404 FEATURE_DISABLED on every route while the flag is off', async () => {
    const a = await mk();
    await ctx
      .get<AppSettingsService>(AppSettingsService)
      .set(APP_SETTING_KEYS.STORIES_ENABLED, false, null);
    for (const res of [
      await auth(ctx.http.get(`${API}/stories/feed`), a.accessToken),
      await auth(ctx.http.get(`${API}/users/${a.user.id}/stories`), a.accessToken),
      await auth(ctx.http.post(`${API}/stories`).send({}), a.accessToken),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('FEATURE_DISABLED');
    }
  });
});
