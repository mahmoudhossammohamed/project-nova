import { ProcessingStatus, Visibility } from '../src/generated/prisma/client';
import { createB2App, type B2App } from './helpers/b2-app';
import { counterMismatches } from './helpers/counters';
import { auth, createLoggedInUser } from './helpers/factories';
import { resetDb } from './helpers/test-app';

const API = '/api/v1';

describe('Comments (e2e)', () => {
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
  const comment = (t: string, videoId: string, body: string, parentId?: string) =>
    auth(ctx.http.post(`${API}/videos/${videoId}/comments`).send({ body, parentId }), t);
  const noMismatch = async () => expect(await counterMismatches(ctx)).toEqual({});
  const videoCount = async (id: string) =>
    (await ctx.prisma.video.findUniqueOrThrow({ where: { id } })).commentsCount;

  it('creates top-level comments and replies with max depth 1', async () => {
    const [owner, a, b] = [await mk(), await mk(), await mk()];
    const v = await video(owner.user.id);
    const top = (await comment(a.accessToken, v.id, '  hello  ').expect(201)).body;
    expect(top).toMatchObject({ body: 'hello', parentId: null, replyTo: null, isRemoved: false });
    expect(top.viewer).toEqual({ liked: false, canDelete: true });

    const reply = (await comment(b.accessToken, v.id, 'hi', top.id).expect(201)).body;
    expect(reply).toMatchObject({ parentId: top.id, replyTo: null });
    const nested = (await comment(a.accessToken, v.id, 'thx', reply.id).expect(201)).body;
    expect(nested.parentId).toBe(top.id);
    expect(nested.replyTo.id).toBe(b.user.id);

    expect(await videoCount(v.id)).toBe(3);
    const list = await auth(ctx.http.get(`${API}/videos/${v.id}/comments`), b.accessToken).expect(
      200,
    );
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].repliesCount).toBe(2);
    const replies = await ctx.http.get(`${API}/comments/${top.id}/replies`).expect(200);
    expect(replies.body.items.map((r: { id: string }) => r.id)).toEqual([reply.id, nested.id]);
    await noMismatch();
  });

  it('validates body and parent', async () => {
    const [owner, a] = [await mk(), await mk()];
    const v = await video(owner.user.id);
    const v2 = await video(owner.user.id);
    await comment(a.accessToken, v.id, '   ').expect(400);
    await comment(a.accessToken, v.id, 'x'.repeat(501)).expect(400);
    await comment(a.accessToken, v.id, 'x'.repeat(500)).expect(201);
    const top = (await comment(a.accessToken, v.id, 'ok').expect(201)).body;
    await comment(a.accessToken, v2.id, 'cross', top.id).expect(404);
    await comment(a.accessToken, v.id, 'ghost', '00000000-0000-4000-8000-000000000000').expect(404);
    await ctx.http.post(`${API}/videos/${v.id}/comments`).send({ body: 'x' }).expect(401);
  });

  it('honours allowComments, visibility and blocks', async () => {
    const [owner, a, blocked] = [await mk(), await mk(), await mk()];
    const closed = await video(owner.user.id, { allowComments: false });
    await comment(a.accessToken, closed.id, 'nope').expect(403);
    await comment(owner.accessToken, closed.id, 'owner may').expect(201);

    const priv = await video(owner.user.id, { visibility: Visibility.PRIVATE });
    await comment(a.accessToken, priv.id, 'x').expect(404);
    await auth(ctx.http.get(`${API}/videos/${priv.id}/comments`), a.accessToken).expect(404);

    const open = await video(owner.user.id);
    await ctx.prisma.block.create({
      data: { blockerId: owner.user.id, blockedId: blocked.user.id },
    });
    await comment(blocked.accessToken, open.id, 'x').expect(404);
  });

  it('hides comments of blocked users and keeps tombstones for threads', async () => {
    const [owner, a, b, viewer] = [await mk(), await mk(), await mk(), await mk()];
    const v = await video(owner.user.id);
    const top = (await comment(a.accessToken, v.id, 'parent').expect(201)).body;
    await comment(b.accessToken, v.id, 'child', top.id).expect(201);
    const lone = (await comment(a.accessToken, v.id, 'lonely').expect(201)).body;

    await auth(ctx.http.delete(`${API}/comments/${top.id}`), a.accessToken).expect(204);
    await auth(ctx.http.delete(`${API}/comments/${lone.id}`), a.accessToken).expect(204);
    await auth(ctx.http.delete(`${API}/comments/${lone.id}`), a.accessToken).expect(404);
    expect(await videoCount(v.id)).toBe(1);

    const list = await auth(
      ctx.http.get(`${API}/videos/${v.id}/comments`),
      viewer.accessToken,
    ).expect(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({
      id: top.id,
      body: '',
      isRemoved: true,
      repliesCount: 1,
    });
    const replies = await ctx.http.get(`${API}/comments/${top.id}/replies`).expect(200);
    expect(replies.body.items).toHaveLength(1);
    await noMismatch();

    await ctx.prisma.block.create({ data: { blockerId: viewer.user.id, blockedId: b.user.id } });
    const after = await auth(
      ctx.http.get(`${API}/comments/${top.id}/replies`),
      viewer.accessToken,
    ).expect(200);
    expect(after.body.items).toHaveLength(0);
  });

  it('enforces delete permissions: author, video owner, moderator', async () => {
    const [owner, a, other, mod] = [
      await mk(),
      await mk(),
      await mk(),
      await mk({ role: 'MODERATOR' }),
    ];
    const v = await video(owner.user.id);
    const mine = (await comment(a.accessToken, v.id, 'one').expect(201)).body;
    await auth(ctx.http.delete(`${API}/comments/${mine.id}`), other.accessToken).expect(403);
    await auth(ctx.http.delete(`${API}/comments/${mine.id}`), owner.accessToken).expect(204);
    const second = (await comment(a.accessToken, v.id, 'two').expect(201)).body;
    const asOwner = await auth(
      ctx.http.get(`${API}/videos/${v.id}/comments`),
      owner.accessToken,
    ).expect(200);
    expect(asOwner.body.items[0].viewer.canDelete).toBe(true);
    const asOther = await auth(
      ctx.http.get(`${API}/videos/${v.id}/comments`),
      other.accessToken,
    ).expect(200);
    expect(asOther.body.items[0].viewer.canDelete).toBe(false);
    await auth(ctx.http.delete(`${API}/comments/${second.id}`), mod.accessToken).expect(204);
    await auth(
      ctx.http.delete(`${API}/comments/00000000-0000-4000-8000-000000000000`),
      a.accessToken,
    ).expect(404);
    expect(await ctx.prisma.auditLog.count({ where: { entityType: 'comment' } })).toBe(2);
    expect(await videoCount(v.id)).toBe(0);
    await noMismatch();
  });

  it('likes and unlikes idempotently with consistent counters', async () => {
    const [owner, a, b] = [await mk(), await mk(), await mk()];
    const v = await video(owner.user.id);
    const c = (await comment(a.accessToken, v.id, 'likeme').expect(201)).body;
    const like = () => auth(ctx.http.post(`${API}/comments/${c.id}/like`), b.accessToken);
    expect((await like().expect(200)).body).toEqual({ liked: true, likesCount: 1 });
    expect((await like().expect(200)).body).toEqual({ liked: true, likesCount: 1 });
    await Promise.all(Array.from({ length: 5 }, () => like().expect(200)));
    expect(ctx.notifications.filter((n) => n.type === 'COMMENT_LIKE')).toHaveLength(1);

    const list = await auth(ctx.http.get(`${API}/videos/${v.id}/comments`), b.accessToken).expect(
      200,
    );
    expect(list.body.items[0]).toMatchObject({ likesCount: 1, viewer: { liked: true } });
    const unlike = () => auth(ctx.http.delete(`${API}/comments/${c.id}/like`), b.accessToken);
    expect((await unlike().expect(200)).body).toEqual({ liked: false, likesCount: 0 });
    expect((await unlike().expect(200)).body).toEqual({ liked: false, likesCount: 0 });
    await noMismatch();
  });

  it('sorts by top and new with stable cursors', async () => {
    const [owner, a, b] = [await mk(), await mk(), await mk()];
    const v = await video(owner.user.id);
    const ids: string[] = [];
    for (const text of ['c1', 'c2', 'c3', 'c4']) {
      ids.push((await comment(a.accessToken, v.id, text).expect(201)).body.id);
    }
    await auth(ctx.http.post(`${API}/comments/${ids[1]}/like`), b.accessToken).expect(200);
    await auth(ctx.http.post(`${API}/comments/${ids[1]}/like`), a.accessToken).expect(200);
    await auth(ctx.http.post(`${API}/comments/${ids[0]}/like`), b.accessToken).expect(200);

    const walk = async (sort: string) => {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const res: { body: { items: Array<{ id: string }>; nextCursor: string | null } } =
          await ctx.http
            .get(`${API}/videos/${v.id}/comments`)
            .query({ sort, limit: 2, ...(cursor ? { cursor } : {}) })
            .expect(200);
        seen.push(...res.body.items.map((i: { id: string }) => i.id));
        cursor = res.body.nextCursor;
      } while (cursor);
      return seen;
    };
    expect(await walk('top')).toEqual([ids[1], ids[0], ids[3], ids[2]]);
    expect(await walk('new')).toEqual([...ids].reverse());
    await ctx.http.get(`${API}/videos/${v.id}/comments?cursor=garbage`).expect(400);
  });

  it('notifies video owner, replied user and mentions without duplicates', async () => {
    const [owner, a, b, c] = [await mk(), await mk(), await mk(), await mk()];
    const v = await video(owner.user.id);
    const top = (await comment(a.accessToken, v.id, 'first').expect(201)).body;
    expect(ctx.notifications.map((n) => [n.type, n.recipientId])).toEqual([
      ['COMMENT', owner.user.id],
    ]);

    ctx.notifications.length = 0;
    await comment(
      b.accessToken,
      v.id,
      `@${a.user.username} @${c.user.username} @${owner.user.username} @${b.user.username} @nobody_here`,
      top.id,
    ).expect(201);
    const byRecipient = Object.fromEntries(ctx.notifications.map((n) => [n.recipientId, n.type]));
    expect(byRecipient).toEqual({
      [a.user.id]: 'COMMENT_REPLY',
      [c.user.id]: 'MENTION',
      [owner.user.id]: 'MENTION',
    });
    expect(ctx.notifications).toHaveLength(3);

    // blocked users are not notified
    ctx.notifications.length = 0;
    await ctx.prisma.block.create({ data: { blockerId: c.user.id, blockedId: b.user.id } });
    await comment(b.accessToken, v.id, `@${c.user.username}`).expect(201);
    expect(ctx.notifications.some((n) => n.recipientId === c.user.id)).toBe(false);
  });

  it('removed-by-moderation comments are tombstoned without double counting', async () => {
    const [owner, a, b] = [await mk(), await mk(), await mk()];
    const v = await video(owner.user.id);
    const top = (await comment(a.accessToken, v.id, 'bad').expect(201)).body;
    await comment(b.accessToken, v.id, 'reply', top.id).expect(201);
    await ctx.prisma.$transaction([
      ctx.prisma.comment.update({ where: { id: top.id }, data: { moderationStatus: 'REMOVED' } }),
      ctx.prisma.video.update({ where: { id: v.id }, data: { commentsCount: { decrement: 1 } } }),
    ]);
    await auth(ctx.http.delete(`${API}/comments/${top.id}`), a.accessToken).expect(204);
    expect(await videoCount(v.id)).toBe(1);
    await noMismatch();
  });

  it('keeps counters correct under parallel replies and deletes', async () => {
    const [owner, a] = [await mk(), await mk()];
    const v = await video(owner.user.id);
    const top = (await comment(a.accessToken, v.id, 'top').expect(201)).body;
    const replies = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        comment(owner.accessToken, v.id, `r${i}`, top.id).expect(201),
      ),
    );
    await Promise.all(
      replies
        .slice(0, 3)
        .flatMap((r) => [
          auth(ctx.http.delete(`${API}/comments/${r.body.id}`), owner.accessToken),
          auth(ctx.http.delete(`${API}/comments/${r.body.id}`), owner.accessToken),
        ]),
    );
    expect(await videoCount(v.id)).toBe(4);
    await noMismatch();
  });

  it('uses a constant number of queries per page', async () => {
    const [owner, a] = [await mk(), await mk()];
    const v = await video(owner.user.id);
    const users = await Promise.all(Array.from({ length: 8 }, () => mk()));
    for (const u of users)
      await comment(u.accessToken, v.id, `hello @${a.user.username}`).expect(201);
    const queries = await countQueries(() =>
      auth(ctx.http.get(`${API}/videos/${v.id}/comments?limit=8`), a.accessToken).expect(200),
    );
    expect(queries).toBeLessThan(14);
  });

  it('reports a visible comment through the reports port', async () => {
    const [owner, a] = [await mk(), await mk()];
    const v = await video(owner.user.id);
    const c = (await comment(a.accessToken, v.id, 'meh').expect(201)).body;
    await auth(
      ctx.http.post(`${API}/comments/${c.id}/report`).send({ reason: 'SPAM' }),
      owner.accessToken,
    ).expect(201);
    await auth(
      ctx.http.post(`${API}/comments/${c.id}/report`).send({ reason: 'bogus' }),
      owner.accessToken,
    ).expect(400);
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
