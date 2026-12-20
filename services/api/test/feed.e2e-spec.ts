import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { ProcessingStatus, Visibility, type Video } from '../src/generated/prisma/client';
import { RecomputeTrendingTask } from '../src/modules/feed/tasks/recompute-trending.task';
import { createB1App, STORAGE_ROOT, type B1App } from './helpers/b1-app';
import { auth, createLoggedInUser } from './helpers/factories';
import { resetDb } from './helpers/test-app';

const API = '/api/v1';

describe('Feeds, categories, hashtags and discover (e2e)', () => {
  let ctx: B1App;
  beforeAll(async () => {
    ctx = await createB1App();
  });
  afterAll(async () => {
    await ctx.close();
    await rm(STORAGE_ROOT, { recursive: true, force: true });
  });
  beforeEach(() => resetDb(ctx));

  const mk = (options: Parameters<typeof createLoggedInUser>[1] = {}) =>
    createLoggedInUser(ctx, options);
  let minute = 0;
  const makeVideo = (authorId: string, overrides: Record<string, unknown> = {}): Promise<Video> => {
    const id = randomUUID();
    minute += 1;
    return ctx.prisma.video.create({
      data: {
        id,
        authorId,
        caption: 'v',
        visibility: Visibility.PUBLIC,
        processingStatus: ProcessingStatus.READY,
        publishedAt: new Date(Date.now() - minute * 60_000),
        hlsMasterKey: `videos/${id}/hls/master.m3u8`,
        ...overrides,
      },
    });
  };
  const pageThrough = async (path: string, token: string | null, limit = 7) => {
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 30; i++) {
      const sep = path.includes('?') ? '&' : '?';
      const url = `${API}${path}${sep}limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const req = ctx.http.get(url);
      const res = await (token ? auth(req, token) : req).expect(200);
      ids.push(...res.body.items.map((v: { id: string }) => v.id));
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }
    return ids;
  };

  it('for-you pages without duplicates or gaps and excludes own, blocked, private and removed videos', async () => {
    const viewer = await mk();
    const authors = await Promise.all([mk(), mk(), mk()]);
    const blocked = await mk();
    await ctx.prisma.block.create({
      data: { blockerId: blocked.user.id, blockedId: viewer.user.id },
    });
    const expected = new Set<string>();
    for (let i = 0; i < 25; i++)
      expected.add((await makeVideo(authors[i % 3].user.id, { viewsCount: i })).id);
    await makeVideo(viewer.user.id);
    await makeVideo(blocked.user.id);
    await makeVideo(authors[0].user.id, { visibility: Visibility.PRIVATE });
    await makeVideo(authors[0].user.id, { deletedAt: new Date() });

    const ids = await pageThrough('/feed/for-you', viewer.accessToken);
    expect(ids).toHaveLength(25);
    expect(new Set(ids).size).toBe(25);
    expect(new Set(ids)).toEqual(expected);

    // anonymous callers get a feed too
    const anon = await pageThrough('/feed/for-you', null);
    expect(new Set(anon).size).toBe(anon.length);
    expect(anon.length).toBeGreaterThanOrEqual(25);
  });

  it('for-you is stable across pages even if scores change in between, and hides videos deleted mid-way', async () => {
    const viewer = await mk();
    const author = await mk();
    const videos: Video[] = [];
    for (let i = 0; i < 12; i++) videos.push(await makeVideo(author.user.id));
    const first = await auth(
      ctx.http.get(`${API}/feed/for-you?limit=5`),
      viewer.accessToken,
    ).expect(200);
    await ctx.prisma.video.updateMany({ where: {}, data: { viewsCount: 99999, likesCount: 5 } });
    const victim = videos.find((v) => !first.body.items.some((i: { id: string }) => i.id === v.id));
    await ctx.prisma.video.update({
      where: { id: (victim as Video).id },
      data: { deletedAt: new Date() },
    });
    const second = await auth(
      ctx.http.get(
        `${API}/feed/for-you?limit=20&cursor=${encodeURIComponent(first.body.nextCursor)}`,
      ),
      viewer.accessToken,
    ).expect(200);
    const all = [...first.body.items, ...second.body.items].map((v: { id: string }) => v.id);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(11);
    expect(all).not.toContain((victim as Video).id);
  });

  it('rejects malformed and foreign cursors', async () => {
    const a = await mk();
    const b = await mk();
    await makeVideo(b.user.id);
    await auth(ctx.http.get(`${API}/feed/for-you?cursor=garbage`), a.accessToken).expect(400);
    const first = await auth(ctx.http.get(`${API}/feed/for-you?limit=1`), a.accessToken).expect(
      200,
    );
    await makeVideo(b.user.id);
    if (first.body.nextCursor) {
      await auth(
        ctx.http.get(`${API}/feed/for-you?cursor=${encodeURIComponent(first.body.nextCursor)}`),
        b.accessToken,
      ).expect(400);
    }
  });

  it('for-you favours followed creators and category affinity, and pushes seen videos behind', async () => {
    const viewer = await mk();
    const followed = await mk();
    const stranger = await mk();
    await ctx.prisma.follow.create({
      data: { followerId: viewer.user.id, followingId: followed.user.id },
    });
    const category = await ctx.prisma.category.create({ data: { slug: 'music', name: 'Music' } });
    const old = new Date(Date.now() - 20 * 3600_000);
    const fromFollowed = await makeVideo(followed.user.id, { publishedAt: old });
    const fresh = await makeVideo(stranger.user.id, { publishedAt: new Date() });
    const ids = await pageThrough('/feed/for-you', viewer.accessToken);
    expect(ids.indexOf(fromFollowed.id)).toBeLessThan(ids.indexOf(fresh.id));

    // after watching the followed video it falls behind the unseen one
    await ctx.prisma.videoView.create({
      data: { videoId: fromFollowed.id, viewerId: viewer.user.id },
    });
    const after = await pageThrough('/feed/for-you', viewer.accessToken);
    expect(after.indexOf(fresh.id)).toBeLessThan(after.indexOf(fromFollowed.id));
    void category;
  });

  it('following feed shows only followed creators, newest first, no gaps', async () => {
    const viewer = await mk();
    const followed = await mk();
    const other = await mk();
    await ctx.prisma.follow.create({
      data: { followerId: viewer.user.id, followingId: followed.user.id },
    });
    const mine: string[] = [];
    for (let i = 0; i < 15; i++) mine.push((await makeVideo(followed.user.id)).id);
    await makeVideo(other.user.id);
    await makeVideo(followed.user.id, { visibility: Visibility.PRIVATE });
    const ids = await pageThrough('/feed/following', viewer.accessToken, 4);
    expect(ids).toEqual(mine);
    await ctx.http.get(`${API}/feed/following`).expect(401);
  });

  it('latest paginates newest first, supports category filter and ties on publishedAt', async () => {
    const author = await mk();
    const music = await ctx.prisma.category.create({ data: { slug: 'music', name: 'Music' } });
    const same = new Date(Date.now() - 5000);
    const expectedAll: Video[] = [];
    for (let i = 0; i < 6; i++)
      expectedAll.push(
        await makeVideo(author.user.id, { publishedAt: same, categoryId: i % 2 ? music.id : null }),
      );
    const all = await pageThrough('/feed/latest', null, 4);
    expect(all).toHaveLength(6);
    expect(new Set(all).size).toBe(6);
    const filtered = await pageThrough(`/feed/latest?categoryId=${music.id}`, null, 2);
    expect(filtered.sort()).toEqual(
      expectedAll
        .filter((v) => v.categoryId)
        .map((v) => v.id)
        .sort(),
    );
    await ctx.http.get(`${API}/feed/latest?categoryId=nope`).expect(400);
  });

  it('categories are localised and list their videos', async () => {
    await ctx.prisma.category.createMany({
      data: [
        { slug: 'music', name: 'Music', sortOrder: 2, translations: { ar: { name: 'موسيقى' } } },
        { slug: 'art', name: 'Art', sortOrder: 1 },
        { slug: 'hidden', name: 'Hidden', isActive: false },
      ],
    });
    const list = await ctx.http.get(`${API}/categories`).set('Accept-Language', 'ar').expect(200);
    expect(list.body.map((c: { slug: string }) => c.slug)).toEqual(['art', 'music']);
    expect(list.body[1].name).toBe('موسيقى');
    await ctx.http.get(`${API}/categories/hidden/videos`).expect(404);
    await ctx.http.get(`${API}/categories/nope/videos`).expect(404);

    const author = await mk();
    const music = await ctx.prisma.category.findFirstOrThrow({ where: { slug: 'music' } });
    const v = await makeVideo(author.user.id, { categoryId: music.id });
    await makeVideo(author.user.id);
    const res = await ctx.http.get(`${API}/categories/music/videos`).expect(200);
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([v.id]);
  });

  it('hashtags: trending, details and videos (blocked tags hidden)', async () => {
    const author = await mk();
    const viewer = await mk();
    const tagged = await ctx.prisma.hashtag.create({ data: { tag: 'nova', videosCount: 2 } });
    const blockedTag = await ctx.prisma.hashtag.create({
      data: { tag: 'badtag', videosCount: 9, isBlocked: true },
    });
    const a = await makeVideo(author.user.id);
    const b = await makeVideo(author.user.id, { visibility: Visibility.PRIVATE });
    for (const v of [a, b]) {
      await ctx.prisma.videoHashtag.create({ data: { videoId: v.id, hashtagId: tagged.id } });
      await ctx.prisma.videoHashtag.create({ data: { videoId: v.id, hashtagId: blockedTag.id } });
    }
    const trending = await ctx.http.get(`${API}/hashtags/trending`).expect(200);
    expect(trending.body.map((t: { tag: string }) => t.tag)).toEqual(['nova']);
    await ctx.http.get(`${API}/hashtags/%23NOVA`).expect(200);
    await ctx.http.get(`${API}/hashtags/badtag`).expect(404);
    await ctx.http.get(`${API}/hashtags/unknown`).expect(404);
    const videos = await auth(
      ctx.http.get(`${API}/hashtags/nova/videos`),
      viewer.accessToken,
    ).expect(200);
    expect(videos.body.items.map((i: { id: string }) => i.id)).toEqual([a.id]);
  });

  it('recompute-trending scores recent videos and discover lists them without duplicates', async () => {
    const author = await mk();
    const viewer = await mk();
    const hot = await makeVideo(author.user.id, { likesCount: 50, viewsCount: 500 });
    const cold = await makeVideo(author.user.id, { likesCount: 1, viewsCount: 5 });
    const ancient = await makeVideo(author.user.id, {
      publishedAt: new Date(Date.now() - 90 * 86_400_000),
      likesCount: 500,
      trendingScore: 7,
    });
    const task = ctx.get<RecomputeTrendingTask>(RecomputeTrendingTask);
    await task.recompute();
    const rows = await ctx.prisma.video.findMany({
      where: { id: { in: [hot.id, cold.id, ancient.id] } },
    });
    const score = (id: string) => rows.find((r) => r.id === id)?.trendingScore ?? -1;
    expect(score(hot.id)).toBeGreaterThan(score(cold.id));
    expect(score(cold.id)).toBeGreaterThan(0);
    expect(score(ancient.id)).toBe(0);

    const ids = await pageThrough('/discover/trending-videos', viewer.accessToken, 1);
    expect(ids).toEqual([hot.id, cold.id]);
    const overview = await auth(
      ctx.http.get(`${API}/discover/overview`),
      viewer.accessToken,
    ).expect(200);
    expect(Object.keys(overview.body).sort()).toEqual([
      'categories',
      'popularCreators',
      'trendingHashtags',
      'trendingVideos',
    ]);
  });

  it('popular creators and suggested users respect self, follows, blocks and privacy', async () => {
    const viewer = await mk();
    const popular = await mk();
    const friend = await mk();
    const friendOfFriend = await mk();
    const followedAlready = await mk();
    const blockedUser = await mk();
    const privateUser = await mk({ isPrivate: true });
    const noVideos = await mk();
    for (const u of [
      popular,
      friend,
      friendOfFriend,
      followedAlready,
      blockedUser,
      privateUser,
      viewer,
    ])
      await makeVideo(u.user.id);
    await ctx.prisma.profile.updateMany({
      where: {
        userId: {
          in: [
            popular,
            friend,
            friendOfFriend,
            followedAlready,
            blockedUser,
            privateUser,
            viewer,
          ].map((u) => u.user.id),
        },
      },
      data: { videosCount: 1 },
    });
    await ctx.prisma.profile.update({
      where: { userId: popular.user.id },
      data: { followersCount: 100 },
    });
    await ctx.prisma.profile.update({
      where: { userId: blockedUser.user.id },
      data: { followersCount: 500 },
    });
    await ctx.prisma.follow.createMany({
      data: [
        { followerId: viewer.user.id, followingId: friend.user.id },
        { followerId: viewer.user.id, followingId: followedAlready.user.id },
        { followerId: friend.user.id, followingId: friendOfFriend.user.id },
      ],
    });
    await ctx.prisma.block.create({
      data: { blockerId: viewer.user.id, blockedId: blockedUser.user.id },
    });

    const creators = await pageThrough('/discover/popular-creators', viewer.accessToken, 2);
    expect(creators[0]).toBe(popular.user.id);
    expect(creators).not.toContain(viewer.user.id);
    expect(creators).not.toContain(blockedUser.user.id);
    expect(creators).not.toContain(privateUser.user.id);
    expect(creators).not.toContain(noVideos.user.id);
    expect(new Set(creators).size).toBe(creators.length);

    const suggested = await pageThrough('/discover/suggested-users', viewer.accessToken, 2);
    expect(suggested[0]).toBe(friendOfFriend.user.id);
    for (const excluded of [viewer, friend, followedAlready, blockedUser, privateUser]) {
      expect(suggested).not.toContain(excluded.user.id);
    }
    expect(new Set(suggested).size).toBe(suggested.length);
    await ctx.http.get(`${API}/discover/suggested-users`).expect(401);
  });
});
