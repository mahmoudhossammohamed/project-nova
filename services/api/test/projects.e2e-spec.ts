import {
  MediaAssetStatus,
  MediaPurpose,
  ProcessingStatus,
  Visibility,
} from '../src/generated/prisma/client';
import { ActivityTracker } from '../src/common/activity/activity-tracker.service';
import { createB2App, type B2App } from './helpers/b2-app';
import { counterMismatches } from './helpers/counters';
import { auth, createLoggedInUser } from './helpers/factories';
import { resetDb } from './helpers/test-app';

const API = '/api/v1';

describe('Projects & profiles (e2e)', () => {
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
  const video = (authorId: string, overrides: Record<string, unknown> = {}) =>
    ctx.prisma.video.create({
      data: {
        authorId,
        caption: 'v',
        visibility: Visibility.PUBLIC,
        processingStatus: ProcessingStatus.READY,
        publishedAt: new Date(),
        ...overrides,
      },
    });
  let seq = 0;
  const upload = async (ownerId: string, overrides: Record<string, unknown> = {}) =>
    ctx.prisma.mediaAsset.create({
      data: {
        ownerId,
        purpose: MediaPurpose.PROJECT_IMAGE,
        key: `projects/test/${(seq += 1)}-${Math.random().toString(36).slice(2)}.png`,
        mimeType: 'image/png',
        sizeBytes: 10,
        status: MediaAssetStatus.UPLOADED,
        ...overrides,
      },
    });
  const create = (t: string, body: object) =>
    auth(ctx.http.post(`${API}/me/projects`).send(body), t);
  const get = (t: string | null, path: string) =>
    t ? auth(ctx.http.get(API + path), t) : ctx.http.get(API + path);
  const follow = (followerId: string, followingId: string) =>
    ctx.prisma.follow.create({ data: { followerId, followingId } });

  describe('projects', () => {
    it('creates, reads, updates and soft-deletes a project', async () => {
      const owner = await mk();
      const [img1, img2] = [await upload(owner.user.id), await upload(owner.user.id)];
      const v = await video(owner.user.id);
      const res = await create(owner.accessToken, {
        name: ' Portfolio site ',
        description: 'desc',
        skills: ['ts', 'ts', 'nest'],
        externalUrl: 'https://example.com',
        isFeatured: true,
        imageUploadIds: [img1.id, img2.id],
        videoIds: [v.id],
      }).expect(201);
      expect(res.body).toMatchObject({
        name: 'Portfolio site',
        skills: ['ts', 'nest'],
        visibility: 'PUBLIC',
        isFeatured: true,
        likesCount: 0,
        viewer: { liked: false, isOwner: true },
      });
      expect(res.body.images).toHaveLength(2);
      expect(res.body.videos.map((x: { id: string }) => x.id)).toEqual([v.id]);
      expect(
        (await ctx.prisma.mediaAsset.findUniqueOrThrow({ where: { id: img1.id } })).claimedAt,
      ).not.toBeNull();

      const id = res.body.id as string;
      const anon = await get(null, `/projects/${id}`).expect(200);
      expect(anon.body.viewer).toEqual({ liked: false, isOwner: false });

      // keep image 2 (by its ProjectImage id), drop image 1, add a new one
      const img3 = await upload(owner.user.id);
      const keepId = res.body.images[1].id as string;
      const patched = await auth(
        ctx.http.patch(`${API}/projects/${id}`).send({
          name: 'Renamed',
          description: null,
          imageUploadIds: [img3.id, keepId],
          videoIds: [],
        }),
        owner.accessToken,
      ).expect(200);
      expect(patched.body).toMatchObject({ name: 'Renamed', description: null, videos: [] });
      expect(patched.body.images).toHaveLength(2);
      expect(patched.body.images[1].id).toBe(keepId);
      expect(ctx.storage.deletedKeys).toContain(img1.key);

      await auth(ctx.http.delete(`${API}/projects/${id}`), owner.accessToken).expect(204);
      await get(null, `/projects/${id}`).expect(404);
      await auth(ctx.http.delete(`${API}/projects/${id}`), owner.accessToken).expect(404);
      expect(await ctx.prisma.project.count()).toBe(1);
    });

    it('validates input, images and related videos', async () => {
      const [owner, other] = [await mk(), await mk()];
      await create(owner.accessToken, { name: '' }).expect(400);
      await create(owner.accessToken, { name: 'x', externalUrl: 'javascript:alert(1)' }).expect(
        400,
      );
      await create(owner.accessToken, { name: 'x', visibility: 'NOPE' }).expect(400);
      const foreignVideo = await video(other.user.id);
      await create(owner.accessToken, { name: 'x', videoIds: [foreignVideo.id] }).expect(400);
      const foreign = await upload(other.user.id);
      await create(owner.accessToken, { name: 'x', imageUploadIds: [foreign.id] }).expect(404);
      const wrongPurpose = await upload(owner.user.id, { purpose: MediaPurpose.AVATAR });
      await create(owner.accessToken, { name: 'x', imageUploadIds: [wrongPurpose.id] }).expect(400);
      const pending = await upload(owner.user.id, { status: MediaAssetStatus.PENDING });
      const res = await create(owner.accessToken, {
        name: 'x',
        imageUploadIds: [pending.id],
      }).expect(409);
      expect(res.body.code).toBe('UPLOAD_NOT_COMPLETE');
      expect(await ctx.prisma.project.count()).toBe(0);
      await ctx.http.post(`${API}/me/projects`).send({ name: 'x' }).expect(401);
    });

    it('enforces owner-only mutation (403 visible, 404 invisible)', async () => {
      const [owner, other] = [await mk(), await mk()];
      const pub = (await create(owner.accessToken, { name: 'pub' }).expect(201)).body;
      const priv = (
        await create(owner.accessToken, { name: 'priv', visibility: 'PRIVATE' }).expect(201)
      ).body;
      await auth(
        ctx.http.patch(`${API}/projects/${pub.id}`).send({ name: 'x' }),
        other.accessToken,
      ).expect(403);
      await auth(ctx.http.delete(`${API}/projects/${pub.id}`), other.accessToken).expect(403);
      await auth(
        ctx.http.patch(`${API}/projects/${priv.id}`).send({ name: 'x' }),
        other.accessToken,
      ).expect(404);
      await get(other.accessToken, `/projects/${priv.id}`).expect(404);
      await get(owner.accessToken, `/projects/${priv.id}`).expect(200);
    });

    it('applies visibility: FOLLOWERS, private owners, blocks, moderation', async () => {
      const [owner, follower, stranger, blocked] = [await mk(), await mk(), await mk(), await mk()];
      const fp = (
        await create(owner.accessToken, { name: 'fp', visibility: 'FOLLOWERS' }).expect(201)
      ).body;
      await follow(follower.user.id, owner.user.id);
      await get(follower.accessToken, `/projects/${fp.id}`).expect(200);
      await get(stranger.accessToken, `/projects/${fp.id}`).expect(404);
      await get(null, `/projects/${fp.id}`).expect(404);

      const pub = (await create(owner.accessToken, { name: 'pub' }).expect(201)).body;
      await ctx.prisma.block.create({
        data: { blockerId: owner.user.id, blockedId: blocked.user.id },
      });
      await get(blocked.accessToken, `/projects/${pub.id}`).expect(404);
      await ctx.prisma.project.update({
        where: { id: pub.id },
        data: { moderationStatus: 'REMOVED' },
      });
      await get(stranger.accessToken, `/projects/${pub.id}`).expect(404);
    });

    it('only shows related videos the viewer may see', async () => {
      const [owner, stranger] = [await mk(), await mk()];
      const pubVideo = await video(owner.user.id);
      const privVideo = await video(owner.user.id, { visibility: Visibility.PRIVATE });
      const p = (
        await create(owner.accessToken, {
          name: 'p',
          videoIds: [pubVideo.id, privVideo.id],
        }).expect(201)
      ).body;
      expect(p.videos).toHaveLength(2);
      const asStranger = await get(stranger.accessToken, `/projects/${p.id}`).expect(200);
      expect(asStranger.body.videos.map((x: { id: string }) => x.id)).toEqual([pubVideo.id]);
    });

    it('likes idempotently with consistent counters and one notification', async () => {
      const [owner, a] = [await mk(), await mk()];
      const p = (await create(owner.accessToken, { name: 'p' }).expect(201)).body;
      const like = () => auth(ctx.http.post(`${API}/projects/${p.id}/like`), a.accessToken);
      await Promise.all(Array.from({ length: 5 }, () => like().expect(200)));
      expect((await like().expect(200)).body).toEqual({ liked: true, likesCount: 1 });
      expect(ctx.notifications.filter((n) => n.type === 'PROJECT_LIKE')).toHaveLength(1);
      expect((await get(a.accessToken, `/projects/${p.id}`)).body.viewer.liked).toBe(true);
      await auth(ctx.http.delete(`${API}/projects/${p.id}/like`), a.accessToken).expect(200);
      const res = await auth(ctx.http.delete(`${API}/projects/${p.id}/like`), a.accessToken).expect(
        200,
      );
      expect(res.body).toEqual({ liked: false, likesCount: 0 });
      expect(await counterMismatches(ctx)).toEqual({});
    });

    it('reports a project', async () => {
      const [owner, a] = [await mk(), await mk()];
      const p = (await create(owner.accessToken, { name: 'p' }).expect(201)).body;
      await auth(
        ctx.http.post(`${API}/projects/${p.id}/report`).send({ reason: 'SPAM' }),
        a.accessToken,
      ).expect(201);
    });
  });

  describe('profiles', () => {
    it('resolves by id and username (case-insensitive) with the visibility matrix', async () => {
      const [target, viewer] = [await mk({ username: 'MixedCase' }), await mk()];
      const byName = await get(viewer.accessToken, '/users/MIXEDCASE').expect(200);
      const byAt = await get(null, '/users/@mixedcase').expect(200);
      const byId = await get(null, `/users/${target.user.id}`).expect(200);
      expect(byName.body.id).toBe(target.user.id);
      expect(byAt.body.id).toBe(byId.body.id);
      expect(byId.body.viewer).toBeUndefined();
      await get(null, '/users/nobody_here').expect(404);

      for (const status of ['SUSPENDED', 'BANNED', 'PENDING_DELETION', 'DELETED'] as const) {
        await ctx.prisma.user.update({ where: { id: target.user.id }, data: { status } });
        await get(viewer.accessToken, `/users/${target.user.id}`).expect(404);
        await get(viewer.accessToken, `/users/${target.user.id}/videos`).expect(404);
        await get(null, '/users/mixedcase').expect(404);
      }
    });

    it('private profile: header for strangers, content for followers and owner', async () => {
      const [priv, stranger, follower] = [await mk({ isPrivate: true }), await mk(), await mk()];
      await follow(follower.user.id, priv.user.id);
      await create(priv.accessToken, { name: 'secret' }).expect(201);
      const strangerView = await get(stranger.accessToken, `/users/${priv.user.id}`).expect(200);
      expect(strangerView.body).toMatchObject({ isPrivate: true, canViewContent: false });
      expect((await get(follower.accessToken, `/users/${priv.user.id}`)).body.canViewContent).toBe(
        true,
      );
      for (const path of ['videos', 'projects', 'portfolio']) {
        const res = await get(stranger.accessToken, `/users/${priv.user.id}/${path}`).expect(403);
        expect(res.body.code).toBe('PRIVATE_ACCOUNT');
        await get(null, `/users/${priv.user.id}/${path}`).expect(403);
        await get(follower.accessToken, `/users/${priv.user.id}/${path}`).expect(200);
        await get(priv.accessToken, `/users/${priv.user.id}/${path}`).expect(200);
      }
    });

    it('lists videos by audience, newest first, with cursors', async () => {
      const [owner, follower, stranger] = [await mk(), await mk(), await mk()];
      await follow(follower.user.id, owner.user.id);
      const t = (n: number) => new Date(Date.now() - n * 1000);
      const v1 = await video(owner.user.id, { publishedAt: t(5) });
      const v2 = await video(owner.user.id, {
        publishedAt: t(4),
        visibility: Visibility.FOLLOWERS,
      });
      const v3 = await video(owner.user.id, { publishedAt: t(3), visibility: Visibility.PRIVATE });
      await video(owner.user.id, { publishedAt: null }); // draft
      await video(owner.user.id, { moderationStatus: 'REMOVED' });
      const ids = (res: { body: { items: Array<{ id: string }> } }) =>
        res.body.items.map((i) => i.id);
      expect(ids(await get(stranger.accessToken, `/users/${owner.user.id}/videos`))).toEqual([
        v1.id,
      ]);
      expect(ids(await get(follower.accessToken, `/users/${owner.user.id}/videos`))).toEqual([
        v2.id,
        v1.id,
      ]);
      expect(ids(await get(owner.accessToken, `/users/${owner.user.id}/videos`))).toEqual([
        v3.id,
        v2.id,
        v1.id,
      ]);

      const p1 = await get(owner.accessToken, `/users/${owner.user.id}/videos?limit=2`).expect(200);
      const p2 = await get(
        owner.accessToken,
        `/users/${owner.user.id}/videos?limit=2&cursor=${p1.body.nextCursor}`,
      ).expect(200);
      expect([...ids(p1), ...ids(p2)]).toEqual([v3.id, v2.id, v1.id]);
      expect(p2.body.nextCursor).toBeNull();
    });

    it('lists projects and the portfolio (featured + links)', async () => {
      const [owner, stranger] = [await mk(), await mk()];
      await create(owner.accessToken, { name: 'a', isFeatured: true }).expect(201);
      await create(owner.accessToken, { name: 'b' }).expect(201);
      await create(owner.accessToken, {
        name: 'hidden',
        isFeatured: true,
        visibility: 'PRIVATE',
      }).expect(201);
      const list = await get(stranger.accessToken, `/users/${owner.user.id}/projects`).expect(200);
      expect(list.body.items.map((p: { name: string }) => p.name)).toEqual(['b', 'a']);
      const link = await auth(
        ctx.http
          .post(`${API}/me/portfolio-links`)
          .send({ title: 'GH', url: 'https://github.com/x', kind: 'github' }),
        owner.accessToken,
      ).expect(201);
      const portfolio = await get(stranger.accessToken, `/users/${owner.user.id}/portfolio`).expect(
        200,
      );
      expect(portfolio.body.links).toEqual([
        expect.objectContaining({ id: link.body.id, title: 'GH', kind: 'github' }),
      ]);
      expect(portfolio.body.featuredProjects.map((p: { name: string }) => p.name)).toEqual(['a']);
      const own = await get(owner.accessToken, `/users/${owner.user.id}/portfolio`).expect(200);
      expect(own.body.featuredProjects).toHaveLength(2);
    });

    it('manages portfolio links with ownership, validation and a cap', async () => {
      const [a, b] = [await mk(), await mk()];
      await auth(
        ctx.http.post(`${API}/me/portfolio-links`).send({ title: 'x', url: 'ftp://nope' }),
        a.accessToken,
      ).expect(400);
      await auth(
        ctx.http.post(`${API}/me/portfolio-links`).send({ title: '', url: 'https://ok.dev' }),
        a.accessToken,
      ).expect(400);
      const l = (
        await auth(
          ctx.http.post(`${API}/me/portfolio-links`).send({ title: 'Site', url: 'https://ok.dev' }),
          a.accessToken,
        ).expect(201)
      ).body;
      const patched = await auth(
        ctx.http.patch(`${API}/me/portfolio-links/${l.id}`).send({ title: 'New' }),
        a.accessToken,
      ).expect(200);
      expect(patched.body).toMatchObject({ title: 'New', url: 'https://ok.dev' });
      await auth(
        ctx.http.patch(`${API}/me/portfolio-links/${l.id}`).send({ title: 'x' }),
        b.accessToken,
      ).expect(404);
      await auth(ctx.http.delete(`${API}/me/portfolio-links/${l.id}`), b.accessToken).expect(404);
      expect((await get(a.accessToken, '/me/portfolio-links').expect(200)).body).toHaveLength(1);
      await auth(ctx.http.delete(`${API}/me/portfolio-links/${l.id}`), a.accessToken).expect(204);

      const results = await Promise.all(
        Array.from({ length: 25 }, (_, i) =>
          auth(
            ctx.http
              .post(`${API}/me/portfolio-links`)
              .send({ title: `l${i}`, url: 'https://ok.dev' }),
            a.accessToken,
          ),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(20);
      expect(results.filter((r) => r.status === 400)).toHaveLength(5);
    });

    it('serves /me/saved, /me/liked and /me/drafts privately', async () => {
      const [me, author] = [await mk(), await mk()];
      const pub = await video(author.user.id);
      const hidden = await video(author.user.id, { visibility: Visibility.PRIVATE });
      const draft = await video(me.user.id, { publishedAt: null });
      await video(me.user.id); // published, not a draft
      await ctx.prisma.videoSave.createMany({
        data: [
          { userId: me.user.id, videoId: pub.id },
          { userId: me.user.id, videoId: hidden.id },
        ],
      });
      await ctx.prisma.videoLike.create({ data: { userId: me.user.id, videoId: pub.id } });
      const ids = (res: { body: { items: Array<{ id: string }> } }) =>
        res.body.items.map((i) => i.id);
      expect(ids(await get(me.accessToken, '/me/saved').expect(200))).toEqual([pub.id]);
      expect(ids(await get(me.accessToken, '/me/liked').expect(200))).toEqual([pub.id]);
      expect(ids(await get(me.accessToken, '/me/drafts').expect(200))).toEqual([draft.id]);
      await get(null, '/me/saved').expect(401);
      expect(ids(await get(author.accessToken, '/me/saved').expect(200))).toEqual([]);
    });

    it('uses a constant number of queries for project lists', async () => {
      const [owner, viewer] = [await mk(), await mk()];
      const vids = await Promise.all(Array.from({ length: 3 }, () => video(owner.user.id)));
      const addProjects = async (n: number) => {
        for (let i = 0; i < n; i += 1) {
          const image = await upload(owner.user.id);
          await create(owner.accessToken, {
            name: `p${i}`,
            videoIds: vids.map((v) => v.id),
            imageUploadIds: [image.id],
          }).expect(201);
        }
      };
      const list = () =>
        countQueries(() =>
          get(viewer.accessToken, `/users/${owner.user.id}/projects?limit=20`).expect(200),
        );
      // The auth guard records activity without awaiting it; settle the viewer's first-touch
      // writes now so they cannot land inside a measured request.
      await ctx.app.get(ActivityTracker).touch(viewer.user.id);
      await addProjects(2);
      await list();
      const small = await list();
      await addProjects(8);
      expect(await list()).toBe(small);
    });
  });
});

async function countQueries(run: () => PromiseLike<unknown>): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pg = require('pg') as typeof import('pg');
  const original = pg.Client.prototype.query;
  let n = 0;
  (pg.Client.prototype as unknown as { query: unknown }).query = function (
    this: unknown,
    ...args: unknown[]
  ) {
    n += 1;
    return (original as (...a: unknown[]) => unknown).apply(this, args);
  };
  try {
    await run();
  } finally {
    pg.Client.prototype.query = original;
  }
  return n;
}
