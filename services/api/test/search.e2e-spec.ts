import { JOBS } from '@nova/shared-contracts';
import { PruneSearchEventsTask } from '../src/modules/search/tasks/prune-search-events.task';
import { auth, createLoggedInUser, createUser } from './helpers/factories';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

const API = '/api/v1';

describe('Search (e2e)', () => {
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

  const search = (params: Record<string, string | number | boolean>, token?: string) => {
    const req = ctx.http.get(`${API}/search`).query(params);
    return token ? auth(req, token) : req;
  };
  const video = (authorId: string, caption: string, extra: Record<string, unknown> = {}) =>
    ctx.prisma.video.create({
      data: {
        authorId,
        caption,
        processingStatus: 'READY',
        publishedAt: new Date(),
        ...extra,
      },
    });
  const usernames = (body: { items: Array<{ username: string }> }) =>
    body.items.map((u) => u.username);

  describe('users', () => {
    it('ranks exact > prefix > substring, then popularity and the verified boost', async () => {
      const exact = await createUser(ctx, { username: 'nova', displayName: 'Someone' });
      const prefix = await createUser(ctx, { username: 'novastar', displayName: 'Star' });
      const substring = await createUser(ctx, { username: 'supernova', displayName: 'Super' });
      const verified = await createUser(ctx, { username: 'novaverified', displayName: 'V' });
      await ctx.prisma.user.update({ where: { id: verified.user.id }, data: { isVerified: true } });
      await ctx.prisma.profile.update({
        where: { userId: substring.user.id },
        data: { followersCount: 100000 },
      });
      await createUser(ctx, { username: 'unrelated', displayName: 'Nobody' });

      const res = await search({ q: 'Nova', type: 'users' }).expect(200);
      const names = usernames(res.body);
      expect(names).toEqual(['nova', 'novaverified', 'novastar', 'supernova']);
      expect(names).not.toContain('unrelated');
      expect(exact.user.id).toBeDefined();
      expect(prefix.user.id).toBeDefined();
    });

    it('matches display names, treats wildcards literally and filters verified/skill', async () => {
      const ada = await createUser(ctx, { username: 'ada01', displayName: 'Ada Lovelace' });
      await createUser(ctx, { username: 'plain', displayName: 'Plain User' });
      await ctx.prisma.profile.update({
        where: { userId: ada.user.id },
        data: { skills: ['Flutter'] },
      });
      await ctx.prisma.user.update({ where: { id: ada.user.id }, data: { isVerified: true } });

      expect(usernames((await search({ q: 'lovelace', type: 'users' })).body)).toEqual(['ada01']);
      expect((await search({ q: '%', type: 'users' })).body.items).toHaveLength(0);
      expect(usernames((await search({ q: 'a', type: 'users', verifiedOnly: true })).body)).toEqual(
        ['ada01'],
      );
      expect(usernames((await search({ q: 'a', type: 'users', skill: 'flutter' })).body)).toEqual([
        'ada01',
      ]);
      expect((await search({ q: 'a', type: 'users', skill: 'rust' })).body.items).toHaveLength(0);
    });

    it('hides blocked, banned and (for the blocked party) blocking users', async () => {
      const viewer = await createLoggedInUser(ctx, { username: 'viewer1' });
      const blocked = await createUser(ctx, { username: 'zed.blocked' });
      const blocker = await createUser(ctx, { username: 'zed.blocker' });
      await createUser(ctx, { username: 'zed.banned', status: 'BANNED' });
      await createUser(ctx, { username: 'zed.ok' });
      await ctx.prisma.block.create({
        data: { blockerId: viewer.user.id, blockedId: blocked.user.id },
      });
      await ctx.prisma.block.create({
        data: { blockerId: blocker.user.id, blockedId: viewer.user.id },
      });
      const res = await search({ q: 'zed', type: 'users' }, viewer.accessToken).expect(200);
      expect(usernames(res.body)).toEqual(['zed.ok']);
      expect(usernames((await search({ q: 'zed', type: 'users' })).body).sort()).toEqual([
        'zed.blocked',
        'zed.blocker',
        'zed.ok',
      ]);
    });

    it('paginates with an opaque cursor without gaps or duplicates', async () => {
      for (let i = 0; i < 5; i++) await createUser(ctx, { username: `page.user${i}` });
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const res: { body: { items: Array<{ username: string }>; nextCursor: string | null } } =
          await search({ q: 'page.user', type: 'users', limit: 2, ...(cursor ? { cursor } : {}) });
        expect(res.body.items.length).toBeLessThanOrEqual(2);
        seen.push(...usernames(res.body));
        cursor = res.body.nextCursor;
        pages += 1;
      } while (cursor);
      expect(pages).toBe(3);
      expect(new Set(seen).size).toBe(5);
      await search({ q: 'page', type: 'users', cursor: '!!bad' }).expect(400);
    });

    it('validates the query', async () => {
      await search({ q: '', type: 'users' }).expect(400);
      await search({ q: 'x', type: 'nonsense' }).expect(400);
      expect((await search({ q: '###', type: 'users' }).expect(200)).body.items).toEqual([]);
    });
  });

  describe('videos, hashtags, categories, projects', () => {
    it('only returns videos the viewer may see and finds them by caption and hashtag', async () => {
      const author = await createUser(ctx, { username: 'maker' });
      const privateAuthor = await createUser(ctx, { username: 'closed', isPrivate: true });
      const follower = await createLoggedInUser(ctx, { username: 'fan' });
      await ctx.prisma.follow.create({
        data: { followerId: follower.user.id, followingId: privateAuthor.user.id },
      });
      const cat = await ctx.prisma.category.create({ data: { slug: 'tech', name: 'Technology' } });
      const visible = await video(author.user.id, 'Flutter animations', { categoryId: cat.id });
      await video(author.user.id, 'flutter secret', { visibility: 'PRIVATE' });
      await video(author.user.id, 'flutter draft', { publishedAt: null });
      await video(author.user.id, 'flutter processing', { processingStatus: 'PROCESSING' });
      await video(author.user.id, 'flutter removed', { moderationStatus: 'REMOVED' });
      await video(author.user.id, 'flutter deleted', { deletedAt: new Date() });
      const closedVideo = await video(privateAuthor.user.id, 'flutter from a private account');
      const tagged = await video(author.user.id, 'no match here');
      const tag = await ctx.prisma.hashtag.create({ data: { tag: 'flutterdev', videosCount: 1 } });
      await ctx.prisma.videoHashtag.create({ data: { videoId: tagged.id, hashtagId: tag.id } });

      const anon = await search({ q: 'flutter', type: 'videos' }).expect(200);
      expect(anon.body.items.map((v: { id: string }) => v.id).sort()).toEqual(
        [visible.id, tagged.id].sort(),
      );
      const asFollower = await search({ q: 'flutter', type: 'videos' }, follower.accessToken);
      expect(asFollower.body.items.map((v: { id: string }) => v.id)).toContain(closedVideo.id);
      const filtered = await search({ q: 'flutter', type: 'videos', categoryId: cat.id });
      expect(filtered.body.items.map((v: { id: string }) => v.id)).toEqual([visible.id]);
    });

    it('searches hashtags (ignoring blocked ones) and categories', async () => {
      await ctx.prisma.hashtag.createMany({
        data: [
          { tag: 'design', videosCount: 10 },
          { tag: 'designsystems', videosCount: 40 },
          { tag: 'webdesign', videosCount: 99 },
          { tag: 'designhidden', videosCount: 5, isBlocked: true },
          { tag: 'designempty', videosCount: 0 },
        ],
      });
      await ctx.prisma.category.createMany({
        data: [
          { slug: 'design', name: 'Design' },
          { slug: 'music', name: 'Music' },
          { slug: 'old-design', name: 'Old design', isActive: false },
        ],
      });
      const tags = await search({ q: '#Design', type: 'hashtags' }).expect(200);
      expect(tags.body.items.map((t: { tag: string }) => t.tag)).toEqual([
        'design',
        'designsystems',
        'webdesign',
      ]);
      const cats = await search({ q: 'design', type: 'categories' }).expect(200);
      expect(cats.body.items.map((c: { slug: string }) => c.slug)).toEqual(['design']);
    });

    it('returns visible projects and respects skill filters', async () => {
      const owner = await createUser(ctx, { username: 'builder' });
      const open = await ctx.prisma.project.create({
        data: { ownerId: owner.user.id, name: 'Robot arm', skills: ['Rust'] },
      });
      await ctx.prisma.project.create({
        data: { ownerId: owner.user.id, name: 'Robot secret', visibility: 'PRIVATE' },
      });
      await ctx.prisma.project.create({
        data: { ownerId: owner.user.id, name: 'Robot gone', deletedAt: new Date() },
      });
      const res = await search({ q: 'robot', type: 'projects' }).expect(200);
      expect(res.body.items.map((p: { id: string }) => p.id)).toEqual([open.id]);
      expect(
        (await search({ q: 'robot', type: 'projects', skill: 'rust' })).body.items,
      ).toHaveLength(1);
      expect((await search({ q: 'robot', type: 'projects', skill: 'go' })).body.items).toHaveLength(
        0,
      );
    });

    it('type=all returns every section without a cursor', async () => {
      await createUser(ctx, { username: 'allmatch' });
      await ctx.prisma.hashtag.create({ data: { tag: 'allmatch', videosCount: 2 } });
      const res = await search({ q: 'allmatch' }).expect(200);
      expect(Object.keys(res.body).sort()).toEqual([
        'categories',
        'hashtags',
        'projects',
        'users',
        'videos',
      ]);
      expect(res.body.users).toHaveLength(1);
      expect(res.body.hashtags).toHaveLength(1);
      expect(res.body.nextCursor).toBeUndefined();
    });
  });

  describe('history, suggestions and trending', () => {
    it('records authenticated queries once, keeps newest first and supports deletion', async () => {
      const me = await createLoggedInUser(ctx);
      await search({ q: 'First Query' }, me.accessToken).expect(200);
      await search({ q: 'second' }, me.accessToken).expect(200);
      await search({ q: 'first query' }, me.accessToken).expect(200);
      await search({ q: 'hidden', record: false }, me.accessToken).expect(200);
      await search({ q: 'anonymous' }).expect(200);
      await search({ q: 'x' }, me.accessToken).expect(200);

      const history = await auth(ctx.http.get(`${API}/search/history`), me.accessToken).expect(200);
      expect(history.body.map((h: { query: string }) => h.query)).toEqual([
        'first query',
        'second',
      ]);

      await auth(
        ctx.http.delete(`${API}/search/history/${history.body[0].id}`),
        me.accessToken,
      ).expect(204);
      await auth(
        ctx.http.delete(`${API}/search/history/${history.body[0].id}`),
        me.accessToken,
      ).expect(404);
      await auth(ctx.http.delete(`${API}/search/history`), me.accessToken).expect(204);
      expect((await auth(ctx.http.get(`${API}/search/history`), me.accessToken)).body).toEqual([]);
      await ctx.http.get(`${API}/search/history`).expect(401);
    });

    it("never exposes another user's history entry for deletion", async () => {
      const a = await createLoggedInUser(ctx);
      const b = await createLoggedInUser(ctx);
      await search({ q: 'private thing' }, a.accessToken);
      const [entry] = (await auth(ctx.http.get(`${API}/search/history`), a.accessToken)).body;
      await auth(ctx.http.delete(`${API}/search/history/${entry.id}`), b.accessToken).expect(404);
      expect((await auth(ctx.http.get(`${API}/search/history`), a.accessToken)).body).toHaveLength(
        1,
      );
    });

    it('suggests queries, users and hashtags; trending needs several distinct users', async () => {
      const a = await createLoggedInUser(ctx);
      const b = await createLoggedInUser(ctx);
      await createUser(ctx, { username: 'reactfan' });
      await ctx.prisma.hashtag.create({ data: { tag: 'reactjs', videosCount: 3 } });
      for (const u of [a, b]) await search({ q: 'react native' }, u.accessToken);
      await search({ q: 'react secret' }, a.accessToken);

      const sugg = await ctx.http
        .get(`${API}/search/suggestions`)
        .query({ q: 'React' })
        .expect(200);
      expect(sugg.body.queries).toEqual(['react native']);
      expect(sugg.body.users.map((u: { username: string }) => u.username)).toEqual(['reactfan']);
      expect(sugg.body.hashtags.map((h: { tag: string }) => h.tag)).toEqual(['reactjs']);
      const mine = await auth(
        ctx.http.get(`${API}/search/suggestions`).query({ q: 'react' }),
        a.accessToken,
      ).expect(200);
      expect(mine.body.queries).toEqual(expect.arrayContaining(['react native', 'react secret']));

      const trending = await ctx.http.get(`${API}/search/trending`).expect(200);
      expect(trending.body.queries).toEqual([{ query: 'react native', count: 2 }]);
      expect(Array.isArray(trending.body.hashtags)).toBe(true);
    });

    it('prunes old search events and keeps recent ones', async () => {
      const u = await createUser(ctx);
      const old = new Date(Date.now() - 40 * 86_400_000);
      await ctx.prisma.searchEvent.createMany({
        data: [
          { userId: u.user.id, query: 'old', createdAt: old },
          { userId: u.user.id, query: 'new' },
        ],
      });
      const task = ctx.get<PruneSearchEventsTask>(PruneSearchEventsTask);
      expect(await task.run()).toEqual({ deleted: 1 });
      expect((await ctx.prisma.searchEvent.findMany()).map((e) => e.query)).toEqual(['new']);
      expect(JOBS.PRUNE_SEARCH_EVENTS).toBe('prune-search-events');
    });
  });
});
