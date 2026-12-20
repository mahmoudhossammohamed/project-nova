import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import {
  ModerationStatus,
  ProcessingStatus,
  Visibility,
  type Video,
} from '../src/generated/prisma/client';
import { createB1App, INTERNAL_TOKEN, localPath, STORAGE_ROOT, type B1App } from './helpers/b1-app';
import { counterMismatches } from './helpers/counters';
import { auth, createLoggedInUser } from './helpers/factories';
import { resetDb } from './helpers/test-app';

const API = '/api/v1';
const MP4 = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from('ftypmp42'),
  Buffer.alloc(200, 2),
]);

describe('Videos (e2e)', () => {
  let ctx: B1App;
  beforeAll(async () => {
    ctx = await createB1App();
  });
  afterAll(async () => {
    await ctx.close();
    await rm(STORAGE_ROOT, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await resetDb(ctx);
    ctx.jobs.length = 0;
    ctx.queueFails.value = false;
  });

  const mk = (options: Parameters<typeof createLoggedInUser>[1] = {}) =>
    createLoggedInUser(ctx, options);
  const internal = (
    path: string,
    body: Record<string, unknown>,
    token: string | null = INTERNAL_TOKEN,
  ) => {
    const req = ctx.http.post(`${API}/internal/${path}`);
    if (token) req.set('X-Internal-Token', token);
    return req.send(body);
  };
  const readyBody = (id: string) => ({
    status: 'READY',
    durationMs: 12_000,
    width: 720,
    height: 1280,
    sizeBytes: 5000,
    hlsMasterKey: `videos/${id}/hls/master.m3u8`,
    mp4Key: `videos/${id}/mp4/720p.mp4`,
    thumbnailKey: `videos/${id}/thumb.jpg`,
  });
  /** Draft + upload + complete (job enqueued). */
  const uploaded = async (token: string, body: Record<string, unknown> = {}) => {
    const created = await auth(ctx.http.post(`${API}/videos`), token).send({
      fileName: 'clip.mp4',
      mimeType: 'video/mp4',
      sizeBytes: MP4.length,
      caption: 'Hello #Nova #nova',
      ...body,
    });
    expect(created.status).toBe(201);
    const { video, upload } = created.body;
    await ctx.http.put(localPath(upload.url)).set(upload.headers).send(MP4).expect(200);
    await auth(ctx.http.post(`${API}/videos/${video.id}/upload-complete`), token).expect(200);
    return video.id as string;
  };
  const makeVideo = (authorId: string, overrides: Record<string, unknown> = {}): Promise<Video> => {
    const id = randomUUID();
    return ctx.prisma.video.create({
      data: {
        id,
        authorId,
        caption: 'v',
        visibility: Visibility.PUBLIC,
        processingStatus: ProcessingStatus.READY,
        publishedAt: new Date(),
        hlsMasterKey: `videos/${id}/hls/master.m3u8`,
        ...overrides,
      },
    });
  };

  describe('lifecycle', () => {
    it('create → upload → complete → READY → publish → visible', async () => {
      const owner = await mk();
      const id = await uploaded(owner.accessToken);
      expect(ctx.jobs).toHaveLength(1);
      expect(ctx.jobs[0]).toMatchObject({ name: 'process-video', data: { videoId: id } });

      let status = await auth(ctx.http.get(`${API}/videos/${id}/status`), owner.accessToken).expect(
        200,
      );
      expect(status.body.processingStatus).toBe('UPLOADED');

      await internal(`videos/${id}/processing-progress`, {
        progress: 40,
        stage: 'transcode',
      }).expect(200);
      status = await auth(ctx.http.get(`${API}/videos/${id}/status`), owner.accessToken).expect(
        200,
      );
      expect(status.body).toMatchObject({ processingStatus: 'PROCESSING', progress: 40 });
      // progress never goes backwards
      await internal(`videos/${id}/processing-progress`, { progress: 10, stage: 'probe' }).expect(
        200,
      );
      status = await auth(ctx.http.get(`${API}/videos/${id}/status`), owner.accessToken);
      expect(status.body.progress).toBe(40);

      await internal(`videos/${id}/processing-result`, readyBody(id)).expect(200);
      // idempotent
      await internal(`videos/${id}/processing-result`, readyBody(id)).expect(200);

      // not visible to others until published
      const other = await mk();
      await auth(ctx.http.get(`${API}/videos/${id}`), other.accessToken).expect(404);
      await ctx.http.get(`${API}/videos/${id}`).expect(404);
      const draft = await auth(ctx.http.get(`${API}/videos/${id}`), owner.accessToken).expect(200);
      expect(draft.body).toMatchObject({ isPublished: false, viewer: { isOwner: true } });

      const published = await auth(
        ctx.http.post(`${API}/videos/${id}/publish`),
        owner.accessToken,
      ).expect(200);
      expect(published.body.isPublished).toBe(true);
      expect(published.body.playback.hlsUrl).toContain(`/media/videos/${id}/hls/master.m3u8`);
      expect(published.body.hashtags).toEqual(['nova']);

      const seen = await auth(ctx.http.get(`${API}/videos/${id}`), other.accessToken).expect(200);
      expect(seen.body.viewer).toMatchObject({ liked: false, isOwner: false });
      await ctx.http.get(`${API}/videos/${id}`).expect(200);

      const profile = await ctx.prisma.profile.findUniqueOrThrow({
        where: { userId: owner.user.id },
      });
      expect(profile.videosCount).toBe(1);

      await auth(ctx.http.post(`${API}/videos/${id}/unpublish`), owner.accessToken).expect(200);
      await auth(ctx.http.get(`${API}/videos/${id}`), other.accessToken).expect(404);
      await auth(ctx.http.delete(`${API}/videos/${id}`), owner.accessToken).expect(204);
      await auth(ctx.http.get(`${API}/videos/${id}`), owner.accessToken).expect(404);
      expect(await counterMismatches(ctx)).toEqual({});
    });

    it('auto-publishes when publish was requested while processing', async () => {
      const owner = await mk();
      const id = await uploaded(owner.accessToken);
      const res = await auth(
        ctx.http.post(`${API}/videos/${id}/publish`),
        owner.accessToken,
      ).expect(200);
      expect(res.body.isPublished).toBe(false);
      await internal(`videos/${id}/processing-result`, readyBody(id)).expect(200);
      const row = await ctx.prisma.video.findUniqueOrThrow({ where: { id } });
      expect(row.publishedAt).not.toBeNull();
      const profile = await ctx.prisma.profile.findUniqueOrThrow({
        where: { userId: owner.user.id },
      });
      expect(profile.videosCount).toBe(1);
      expect(await counterMismatches(ctx)).toEqual({});
    });

    it('create with publish:true auto-publishes too', async () => {
      const owner = await mk();
      const id = await uploaded(owner.accessToken, { publish: true });
      await internal(`videos/${id}/processing-result`, readyBody(id)).expect(200);
      expect(
        (await ctx.prisma.video.findUniqueOrThrow({ where: { id } })).publishedAt,
      ).not.toBeNull();
    });

    it('failure path: FAILED result, cannot publish, status shows the error, retry re-enqueues', async () => {
      const owner = await mk();
      const id = await uploaded(owner.accessToken);
      await internal(`videos/${id}/processing-result`, {
        status: 'FAILED',
        error: 'corrupt input',
      }).expect(200);
      const status = await auth(
        ctx.http.get(`${API}/videos/${id}/status`),
        owner.accessToken,
      ).expect(200);
      expect(status.body).toMatchObject({ processingStatus: 'FAILED', error: 'corrupt input' });
      const res = await auth(ctx.http.post(`${API}/videos/${id}/publish`), owner.accessToken);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('VIDEO_NOT_READY');
      await auth(ctx.http.post(`${API}/videos/${id}/upload-complete`), owner.accessToken).expect(
        200,
      );
      expect(ctx.jobs).toHaveLength(2);
      expect(ctx.jobs[0].options?.jobId).not.toEqual(ctx.jobs[1].options?.jobId);
    });

    it('rejects foreign / wrong-key results and unknown videos', async () => {
      const owner = await mk();
      const id = await uploaded(owner.accessToken);
      const bad = await internal(`videos/${id}/processing-result`, {
        ...readyBody(id),
        hlsMasterKey: 'videos/another/hls/master.m3u8',
      });
      expect(bad.status).toBe(400);
      await internal(
        'videos/00000000-0000-4000-8000-000000000000/processing-result',
        readyBody(id),
      ).expect(404);
    });

    it('answers 410 for a deleted video and 503 if the queue is down', async () => {
      const owner = await mk();
      const id = await uploaded(owner.accessToken);
      await auth(ctx.http.delete(`${API}/videos/${id}`), owner.accessToken).expect(204);
      await internal(`videos/${id}/processing-result`, readyBody(id)).expect(410);

      ctx.queueFails.value = true;
      const created = await auth(ctx.http.post(`${API}/videos`), owner.accessToken).send({
        fileName: 'a.mp4',
        mimeType: 'video/mp4',
        sizeBytes: MP4.length,
      });
      await ctx.http
        .put(localPath(created.body.upload.url))
        .set(created.body.upload.headers)
        .send(MP4)
        .expect(200);
      await auth(
        ctx.http.post(`${API}/videos/${created.body.video.id}/upload-complete`),
        owner.accessToken,
      ).expect(503);
    });

    it('validates uploads: MIME, size, foreign owner and missing file', async () => {
      const owner = await mk();
      const other = await mk();
      const base = { fileName: 'a.mp4', mimeType: 'video/mp4', sizeBytes: MP4.length };
      expect(
        (
          await auth(ctx.http.post(`${API}/videos`), owner.accessToken).send({
            ...base,
            mimeType: 'image/png',
          })
        ).status,
      ).toBe(415);
      expect(
        (
          await auth(ctx.http.post(`${API}/videos`), owner.accessToken).send({
            ...base,
            sizeBytes: 50 * 1024 ** 3,
          })
        ).status,
      ).toBe(413);
      const created = await auth(ctx.http.post(`${API}/videos`), owner.accessToken)
        .send(base)
        .expect(201);
      const id = created.body.video.id;
      await auth(ctx.http.post(`${API}/videos/${id}/upload-complete`), owner.accessToken).expect(
        409,
      );
      await auth(ctx.http.post(`${API}/videos/${id}/upload-complete`), other.accessToken).expect(
        404,
      );
      await auth(ctx.http.post(`${API}/videos/${id}/upload-url`), other.accessToken).expect(404);
      await auth(ctx.http.post(`${API}/videos/${id}/upload-url`), owner.accessToken).expect(200);
    });

    it('patch updates caption hashtags and keeps counters consistent', async () => {
      const owner = await mk();
      const v = await makeVideo(owner.user.id);
      await auth(ctx.http.patch(`${API}/videos/${v.id}`), owner.accessToken)
        .send({ caption: 'now #alpha #beta', hashtags: ['Gamma'] })
        .expect(200);
      await auth(ctx.http.patch(`${API}/videos/${v.id}`), owner.accessToken)
        .send({ caption: 'only #beta' })
        .expect(200);
      const res = await auth(ctx.http.get(`${API}/videos/${v.id}`), owner.accessToken).expect(200);
      expect(res.body.hashtags).toEqual(['beta', 'gamma']);
      expect(await counterMismatches(ctx)).toEqual({});
      const stranger = await mk();
      await auth(ctx.http.patch(`${API}/videos/${v.id}`), stranger.accessToken)
        .send({ caption: 'x' })
        .expect(404);
    });
  });

  describe('internal callbacks auth', () => {
    it('requires the X-Internal-Token (constant-time) on every callback', async () => {
      const id = '00000000-0000-4000-8000-000000000000';
      for (const path of [
        `videos/${id}/processing-progress`,
        `videos/${id}/processing-result`,
        `stories/${id}/processing-result`,
      ]) {
        await internal(path, { status: 'FAILED' }, null).expect(401);
        await internal(path, { status: 'FAILED' }, 'wrong-token').expect(401);
        await internal(path, { status: 'FAILED' }, `${INTERNAL_TOKEN}x`).expect(401);
      }
      // a user JWT is not enough either
      const user = await mk();
      await auth(ctx.http.post(`${API}/internal/videos/${id}/processing-result`), user.accessToken)
        .send({ status: 'FAILED' })
        .expect(401);
    });

    it('story results: 404 when the story does not exist', async () => {
      await internal('stories/00000000-0000-4000-8000-000000000000/processing-result', {
        status: 'FAILED',
        error: 'x',
      }).expect(404);
    });
  });

  describe('visibility matrix', () => {
    it('applies public / followers / private / private-account / blocked / removed rules', async () => {
      const author = await mk();
      const privateAuthor = await mk({ isPrivate: true });
      const follower = await mk();
      const stranger = await mk();
      const blocked = await mk();
      await ctx.prisma.follow.create({
        data: { followerId: follower.user.id, followingId: author.user.id },
      });
      await ctx.prisma.follow.create({
        data: { followerId: follower.user.id, followingId: privateAuthor.user.id },
      });
      await ctx.prisma.block.create({
        data: { blockerId: author.user.id, blockedId: blocked.user.id },
      });

      const pub = await makeVideo(author.user.id);
      const followersOnly = await makeVideo(author.user.id, { visibility: Visibility.FOLLOWERS });
      const priv = await makeVideo(author.user.id, { visibility: Visibility.PRIVATE });
      const ofPrivateAccount = await makeVideo(privateAuthor.user.id);
      const removed = await makeVideo(author.user.id, {
        moderationStatus: ModerationStatus.REMOVED,
      });
      const deleted = await makeVideo(author.user.id, { deletedAt: new Date() });
      const draft = await makeVideo(author.user.id, { publishedAt: null });

      const status = async (token: string | null, id: string) => {
        const req = ctx.http.get(`${API}/videos/${id}`);
        return (token ? auth(req, token) : req).then((r) => r.status);
      };
      const expectMatrix = async (token: string | null, expected: Record<string, number>) => {
        const actual: Record<string, number> = {};
        for (const [name, video] of Object.entries({
          pub,
          followersOnly,
          priv,
          ofPrivateAccount,
          removed,
          deleted,
          draft,
        })) {
          actual[name] = await status(token, video.id);
        }
        expect(actual).toEqual(expected);
      };

      await expectMatrix(null, {
        pub: 200,
        followersOnly: 404,
        priv: 404,
        ofPrivateAccount: 404,
        removed: 404,
        deleted: 404,
        draft: 404,
      });
      await expectMatrix(stranger.accessToken, {
        pub: 200,
        followersOnly: 404,
        priv: 404,
        ofPrivateAccount: 404,
        removed: 404,
        deleted: 404,
        draft: 404,
      });
      await expectMatrix(follower.accessToken, {
        pub: 200,
        followersOnly: 200,
        priv: 404,
        ofPrivateAccount: 200,
        removed: 404,
        deleted: 404,
        draft: 404,
      });
      await expectMatrix(blocked.accessToken, {
        pub: 404,
        followersOnly: 404,
        priv: 404,
        ofPrivateAccount: 404,
        removed: 404,
        deleted: 404,
        draft: 404,
      });
      await expectMatrix(author.accessToken, {
        pub: 200,
        followersOnly: 200,
        priv: 200,
        ofPrivateAccount: 404,
        removed: 404,
        deleted: 404,
        draft: 200,
      });
    });

    it('restricted playback uses signed (prefix token) URLs, public videos plain ones', async () => {
      const author = await mk();
      const follower = await mk();
      await ctx.prisma.follow.create({
        data: { followerId: follower.user.id, followingId: author.user.id },
      });
      const pub = await makeVideo(author.user.id);
      const restricted = await makeVideo(author.user.id, { visibility: Visibility.FOLLOWERS });
      const a = await auth(ctx.http.get(`${API}/videos/${pub.id}`), follower.accessToken).expect(
        200,
      );
      const b = await auth(
        ctx.http.get(`${API}/videos/${restricted.id}`),
        follower.accessToken,
      ).expect(200);
      expect(a.body.playback.hlsUrl).not.toContain('sig=');
      expect(b.body.playback.hlsUrl).toContain('sig=');
    });
  });

  describe('likes and saves', () => {
    it('are idempotent with exact counters', async () => {
      const author = await mk();
      const fan = await mk();
      const v = await makeVideo(author.user.id);
      for (let i = 0; i < 3; i++) {
        const res = await auth(ctx.http.post(`${API}/videos/${v.id}/like`), fan.accessToken).expect(
          200,
        );
        expect(res.body).toEqual({ liked: true, likesCount: 1 });
        const saved = await auth(
          ctx.http.post(`${API}/videos/${v.id}/save`),
          fan.accessToken,
        ).expect(200);
        expect(saved.body.saved).toBe(true);
      }
      const view = await auth(ctx.http.get(`${API}/videos/${v.id}`), fan.accessToken).expect(200);
      expect(view.body.viewer).toMatchObject({ liked: true, saved: true });
      expect(view.body.stats).toMatchObject({ likes: 1, saves: 1 });
      for (let i = 0; i < 2; i++) {
        const res = await auth(
          ctx.http.delete(`${API}/videos/${v.id}/like`),
          fan.accessToken,
        ).expect(200);
        expect(res.body).toEqual({ liked: false, likesCount: 0 });
        await auth(ctx.http.delete(`${API}/videos/${v.id}/save`), fan.accessToken).expect(200);
      }
      expect(await counterMismatches(ctx)).toEqual({});
    });

    it('survive parallel duplicate requests and parallel users', async () => {
      const author = await mk();
      const fans = await Promise.all([mk(), mk(), mk()]);
      const v = await makeVideo(author.user.id);
      await Promise.all(
        fans.flatMap((fan) =>
          Array.from({ length: 4 }, () =>
            auth(ctx.http.post(`${API}/videos/${v.id}/like`), fan.accessToken),
          ),
        ),
      );
      await Promise.all(
        Array.from({ length: 5 }, () =>
          auth(ctx.http.post(`${API}/videos/${v.id}/save`), fans[0].accessToken),
        ),
      );
      const row = await ctx.prisma.video.findUniqueOrThrow({ where: { id: v.id } });
      expect(row).toMatchObject({ likesCount: 3, savesCount: 1 });
      expect(
        (await ctx.prisma.profile.findUniqueOrThrow({ where: { userId: author.user.id } }))
          .likesReceived,
      ).toBe(3);
      // racing like/unlike never leaves counters drifting
      await Promise.all([
        ...Array.from({ length: 3 }, () =>
          auth(ctx.http.delete(`${API}/videos/${v.id}/like`), fans[0].accessToken),
        ),
        ...Array.from({ length: 3 }, () =>
          auth(ctx.http.post(`${API}/videos/${v.id}/like`), fans[0].accessToken),
        ),
      ]);
      expect(await counterMismatches(ctx)).toEqual({});
    });

    it('cannot interact with invisible videos or anonymously', async () => {
      const author = await mk();
      const stranger = await mk();
      const priv = await makeVideo(author.user.id, { visibility: Visibility.PRIVATE });
      await auth(ctx.http.post(`${API}/videos/${priv.id}/like`), stranger.accessToken).expect(404);
      await auth(ctx.http.post(`${API}/videos/${priv.id}/save`), stranger.accessToken).expect(404);
      await ctx.http.post(`${API}/videos/${priv.id}/like`).expect(401);
    });

    it('updates category affinity', async () => {
      const author = await mk();
      const fan = await mk();
      const category = await ctx.prisma.category.create({ data: { slug: 'music', name: 'Music' } });
      const v = await makeVideo(author.user.id, { categoryId: category.id });
      await auth(ctx.http.post(`${API}/videos/${v.id}/like`), fan.accessToken).expect(200);
      const aff = await ctx.prisma.userCategoryAffinity.findFirstOrThrow({
        where: { userId: fan.user.id },
      });
      expect(aff.score).toBeGreaterThan(0);
    });
  });

  describe('views and shares', () => {
    it('dedupes views per viewer, skips the owner and keeps the counter exact', async () => {
      const author = await mk();
      const viewer = await mk();
      const v = await makeVideo(author.user.id);
      const send = (token: string) =>
        auth(ctx.http.post(`${API}/videos/${v.id}/views`), token).send({
          watchedMs: 3000,
          completed: false,
        });
      await Promise.all([
        send(viewer.accessToken),
        send(viewer.accessToken),
        send(viewer.accessToken),
      ]);
      await send(viewer.accessToken);
      await send(author.accessToken);
      const row = await ctx.prisma.video.findUniqueOrThrow({ where: { id: v.id } });
      expect(row.viewsCount).toBe(1);
      expect(await ctx.prisma.videoView.count({ where: { videoId: v.id } })).toBe(1);
      const bad = await auth(ctx.http.post(`${API}/videos/${v.id}/views`), viewer.accessToken).send(
        { watchedMs: -1 },
      );
      expect(bad.status).toBe(400);
    });

    it('share increments the counter and returns a URL', async () => {
      const author = await mk();
      const v = await makeVideo(author.user.id);
      const res = await auth(ctx.http.post(`${API}/videos/${v.id}/share`), author.accessToken).send(
        { channel: 'COPY_LINK' },
      );
      expect([200, 201]).toContain(res.status);
      expect(res.body.shareUrl).toContain(v.id);
      expect(res.body.sharesCount).toBe(1);
    });
  });
});
