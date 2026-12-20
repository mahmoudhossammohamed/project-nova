import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { ProcessingStatus, Visibility } from '../src/generated/prisma/client';
import { createB1App, STORAGE_ROOT, type B1App } from './helpers/b1-app';
import { auth, createLoggedInUser, createUser } from './helpers/factories';
import { resetDb } from './helpers/test-app';

const API = '/api/v1';

/**
 * N+1 guard: the number of SQL statements behind a list endpoint must not depend on the page size.
 * Each endpoint is requested with 3 and with 15 items; the counts must be equal.
 */
describe('List endpoints issue a constant number of queries (e2e)', () => {
  let ctx: B1App;
  let queries = 0;
  beforeAll(async () => {
    ctx = await createB1App();
    (ctx.prisma as unknown as { $on: (e: 'query', cb: () => void) => void }).$on('query', () => {
      queries += 1;
    });
  });
  afterAll(async () => {
    await ctx.close();
    await rm(STORAGE_ROOT, { recursive: true, force: true });
  });
  beforeEach(() => resetDb(ctx));

  const countQueries = async (path: string, token: string | null): Promise<number> => {
    const req = ctx.http.get(`${API}${path}`);
    await (token ? auth(req, token) : req).expect(200); // warm-up (settings caches, etc.)
    queries = 0;
    const res = await (
      token ? auth(ctx.http.get(`${API}${path}`), token) : ctx.http.get(`${API}${path}`)
    ).expect(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    return queries;
  };

  it('feeds, comments and notifications do not run per-item queries', async () => {
    const viewer = await createLoggedInUser(ctx);
    const authors = await Promise.all(Array.from({ length: 15 }, () => createUser(ctx)));
    const videos: string[] = [];
    for (const [i, author] of authors.entries()) {
      const id = randomUUID();
      videos.push(id);
      await ctx.prisma.video.create({
        data: {
          id,
          authorId: author.user.id,
          caption: `clip #tag${i}`,
          visibility: Visibility.PUBLIC,
          processingStatus: ProcessingStatus.READY,
          publishedAt: new Date(Date.now() - i * 60_000),
          hlsMasterKey: `videos/${id}/hls/master.m3u8`,
        },
      });
      await ctx.prisma.videoLike.create({ data: { userId: viewer.user.id, videoId: id } });
      await ctx.prisma.comment.create({
        data: { videoId: id, authorId: author.user.id, body: `c${i}` },
      });
      await ctx.prisma.notification.create({
        data: {
          userId: viewer.user.id,
          actorId: author.user.id,
          type: 'VIDEO_LIKE',
          entityType: 'video',
          entityId: id,
        },
      });
    }
    const target = videos[0];
    for (const [i, author] of authors.entries()) {
      await ctx.prisma.comment.create({
        data: { videoId: target, authorId: author.user.id, body: `top ${i}` },
      });
    }
    const t = viewer.accessToken;
    const endpoints = [
      '/feed/for-you',
      '/feed/latest',
      `/videos/${target}/comments`,
      '/notifications',
    ];
    for (const endpoint of endpoints) {
      const small = await countQueries(`${endpoint}?limit=3`, t);
      const large = await countQueries(`${endpoint}?limit=15`, t);
      expect({ endpoint, queries: large }).toEqual({ endpoint, queries: small });
    }
  });
});
