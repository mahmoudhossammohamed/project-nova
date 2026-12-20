import { ProcessingStatus, Visibility } from '../src/generated/prisma/client';
import { createB2App, type B2App } from './helpers/b2-app';
import { counterMismatches } from './helpers/counters';
import { auth, createLoggedInUser } from './helpers/factories';
import { resetDb } from './helpers/test-app';

const API = '/api/v1';

describe('Social graph (e2e)', () => {
  let ctx: B2App;
  beforeAll(async () => {
    ctx = await createB2App();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    ctx.notifications.length = 0;
  });

  const mk = (isPrivate = false) => createLoggedInUser(ctx, { isPrivate });
  const post = (t: string, path: string, body?: object) =>
    auth(ctx.http.post(API + path).send(body), t);
  const del = (t: string, path: string) => auth(ctx.http.delete(API + path), t);
  const get = (t: string, path: string) => auth(ctx.http.get(API + path), t);
  const counts = async (id: string) =>
    ctx.prisma.profile.findUniqueOrThrow({
      where: { userId: id },
      select: { followersCount: true, followingCount: true },
    });
  const noMismatch = async () => expect(await counterMismatches(ctx)).toEqual({});
  const publishedVideo = (authorId: string) =>
    ctx.prisma.video.create({
      data: {
        authorId,
        caption: 'v',
        visibility: Visibility.PUBLIC,
        processingStatus: ProcessingStatus.READY,
        publishedAt: new Date(),
      },
    });

  it('follows idempotently and keeps counters consistent', async () => {
    const [a, b] = [await mk(), await mk()];
    for (let i = 0; i < 2; i += 1) {
      const res = await post(a.accessToken, `/users/${b.user.id}/follow`).expect(200);
      expect(res.body).toEqual({ status: 'FOLLOWING' });
    }
    expect(await counts(b.user.id)).toMatchObject({ followersCount: 1 });
    expect(await counts(a.user.id)).toMatchObject({ followingCount: 1 });
    expect(ctx.notifications.filter((n) => n.type === 'NEW_FOLLOWER')).toHaveLength(1);

    await del(a.accessToken, `/users/${b.user.id}/follow`).expect(204);
    await del(a.accessToken, `/users/${b.user.id}/follow`).expect(204);
    expect(await counts(b.user.id)).toMatchObject({ followersCount: 0 });
    await noMismatch();
  });

  it('rejects following yourself', async () => {
    const a = await mk();
    const res = await post(a.accessToken, `/users/${a.user.id}/follow`).expect(400);
    expect(res.body.code).toBe('CANNOT_TARGET_SELF');
  });

  it('survives parallel duplicate follows and unfollows', async () => {
    const [a, b] = [await mk(), await mk()];
    await Promise.all(
      Array.from({ length: 8 }, () =>
        post(a.accessToken, `/users/${b.user.id}/follow`).expect(200),
      ),
    );
    expect(await ctx.prisma.follow.count()).toBe(1);
    expect(await counts(b.user.id)).toMatchObject({ followersCount: 1 });
    await Promise.all(
      Array.from({ length: 8 }, () => del(a.accessToken, `/users/${b.user.id}/follow`).expect(204)),
    );
    expect(await ctx.prisma.follow.count()).toBe(0);
    await noMismatch();
  });

  it('handles parallel follow and unfollow races', async () => {
    const [a, b] = [await mk(), await mk()];
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        i % 2 === 0
          ? post(a.accessToken, `/users/${b.user.id}/follow`)
          : del(a.accessToken, `/users/${b.user.id}/follow`),
      ),
    );
    await noMismatch();
  });

  describe('private accounts', () => {
    it('creates a request, hides content, then accept exposes it', async () => {
      const f = await mk();
      const priv = await mk(true);
      const video = await publishedVideo(priv.user.id);

      const res = await post(f.accessToken, `/users/${priv.user.id}/follow`).expect(200);
      expect(res.body).toEqual({ status: 'REQUESTED' });
      await post(f.accessToken, `/users/${priv.user.id}/follow`).expect(200);
      expect(await ctx.prisma.followRequest.count()).toBe(1);
      expect(await ctx.prisma.follow.count()).toBe(0);
      expect(ctx.notifications.filter((n) => n.type === 'FOLLOW_REQUEST')).toHaveLength(1);

      const profile = await get(f.accessToken, `/users/${priv.user.id}`).expect(200);
      expect(profile.body.canViewContent).toBe(false);
      const blocked = await get(f.accessToken, `/users/${priv.user.id}/videos`).expect(403);
      expect(blocked.body.code).toBe('PRIVATE_ACCOUNT');
      await get(f.accessToken, `/users/${priv.user.id}/followers`).expect(403);

      const incoming = await get(priv.accessToken, '/me/follow-requests').expect(200);
      expect(incoming.body.items).toHaveLength(1);
      const requestId = incoming.body.items[0].id as string;
      expect(incoming.body.items[0].requester.id).toBe(f.user.id);

      // only the target may decide
      await post(f.accessToken, `/follow-requests/${requestId}/accept`).expect(404);
      await post(priv.accessToken, `/follow-requests/${requestId}/accept`).expect(204);
      await post(priv.accessToken, `/follow-requests/${requestId}/accept`).expect(204);
      expect(await counts(priv.user.id)).toMatchObject({ followersCount: 1 });
      expect(await counts(f.user.id)).toMatchObject({ followingCount: 1 });
      expect(ctx.notifications.some((n) => n.type === 'FOLLOW_REQUEST_ACCEPTED')).toBe(true);

      const videos = await get(f.accessToken, `/users/${priv.user.id}/videos`).expect(200);
      expect(videos.body.items.map((v: { id: string }) => v.id)).toEqual([video.id]);
      await noMismatch();
    });

    it('reject and cancel leave no follow and no counters', async () => {
      const [f, g] = [await mk(), await mk()];
      const priv = await mk(true);
      await post(f.accessToken, `/users/${priv.user.id}/follow`).expect(200);
      await post(g.accessToken, `/users/${priv.user.id}/follow`).expect(200);
      const incoming = await get(priv.accessToken, '/me/follow-requests').expect(200);
      const forF = incoming.body.items.find(
        (r: { requester: { id: string } }) => r.requester.id === f.user.id,
      );
      await post(priv.accessToken, `/follow-requests/${forF.id}/reject`).expect(204);
      await del(g.accessToken, `/users/${priv.user.id}/follow`).expect(204);
      const after = await get(priv.accessToken, '/me/follow-requests').expect(200);
      expect(after.body.items).toHaveLength(0);
      expect(await ctx.prisma.follow.count()).toBe(0);
      await get(f.accessToken, `/users/${priv.user.id}/videos`).expect(403);
      // a rejected requester can ask again
      await post(f.accessToken, `/users/${priv.user.id}/follow`).expect(200);
      await noMismatch();
    });

    it('accepting parallel with cancel never double counts', async () => {
      const f = await mk();
      const priv = await mk(true);
      await post(f.accessToken, `/users/${priv.user.id}/follow`).expect(200);
      const reqId = (await ctx.prisma.followRequest.findFirstOrThrow()).id;
      await Promise.all([
        post(priv.accessToken, `/follow-requests/${reqId}/accept`),
        del(f.accessToken, `/users/${priv.user.id}/follow`),
        post(priv.accessToken, `/follow-requests/${reqId}/accept`),
      ]);
      await noMismatch();
    });

    it('switching private to public auto-accepts requests with consistent counters', async () => {
      const [f, g] = [await mk(), await mk()];
      const priv = await mk(true);
      await post(f.accessToken, `/users/${priv.user.id}/follow`).expect(200);
      await post(g.accessToken, `/users/${priv.user.id}/follow`).expect(200);
      await auth(
        ctx.http.patch(`${API}/me/privacy`).send({ isPrivate: false }),
        priv.accessToken,
      ).expect(200);
      expect(await counts(priv.user.id)).toMatchObject({ followersCount: 2 });
      await get(f.accessToken, `/users/${priv.user.id}/videos`).expect(200);
      await noMismatch();
    });

    it('lists followers only for followers and the owner', async () => {
      const [f, other] = [await mk(), await mk()];
      const priv = await mk(true);
      await ctx.prisma.follow.create({
        data: { followerId: f.user.id, followingId: priv.user.id },
      });
      await ctx.prisma.profile.update({
        where: { userId: priv.user.id },
        data: { followersCount: 1 },
      });
      await get(f.accessToken, `/users/${priv.user.id}/followers`).expect(200);
      await get(priv.accessToken, `/users/${priv.user.id}/followers`).expect(200);
      await get(other.accessToken, `/users/${priv.user.id}/followers`).expect(403);
    });
  });

  it('removes a follower', async () => {
    const [a, b] = [await mk(), await mk()];
    await post(a.accessToken, `/users/${b.user.id}/follow`).expect(200);
    await del(b.accessToken, `/users/${a.user.id}/followers`).expect(204);
    await del(b.accessToken, `/users/${a.user.id}/followers`).expect(204);
    expect(await ctx.prisma.follow.count()).toBe(0);
    await noMismatch();
  });

  it('lists followers, following and mutual followers', async () => {
    const [me, target, mutual, other] = [await mk(), await mk(), await mk(), await mk()];
    await post(me.accessToken, `/users/${mutual.user.id}/follow`);
    await post(mutual.accessToken, `/users/${target.user.id}/follow`);
    await post(other.accessToken, `/users/${target.user.id}/follow`);
    const followers = await get(me.accessToken, `/users/${target.user.id}/followers`).expect(200);
    expect(followers.body.items).toHaveLength(2);
    const following = await get(me.accessToken, `/users/${me.user.id}/following`).expect(200);
    expect(following.body.items.map((u: { id: string }) => u.id)).toEqual([mutual.user.id]);
    const mutuals = await get(me.accessToken, `/users/${target.user.id}/mutual-followers`).expect(
      200,
    );
    expect(mutuals.body.items.map((u: { id: string }) => u.id)).toEqual([mutual.user.id]);

    const page1 = await get(me.accessToken, `/users/${target.user.id}/followers?limit=1`).expect(
      200,
    );
    expect(page1.body.items).toHaveLength(1);
    const page2 = await get(
      me.accessToken,
      `/users/${target.user.id}/followers?limit=1&cursor=${page1.body.nextCursor}`,
    ).expect(200);
    expect(page2.body.items[0].id).not.toBe(page1.body.items[0].id);
    expect(page2.body.nextCursor).toBeNull();
  });

  describe('blocks', () => {
    it('removes follows both ways, cancels requests and hides users', async () => {
      const [a, b] = [await mk(), await mk()];
      const priv = await mk(true);
      await post(a.accessToken, `/users/${b.user.id}/follow`);
      await post(b.accessToken, `/users/${a.user.id}/follow`);
      await post(a.accessToken, `/users/${priv.user.id}/follow`).expect(200);
      await post(priv.accessToken, `/users/${a.user.id}/follow`).expect(200);
      await noMismatch();

      await post(a.accessToken, `/users/${b.user.id}/block`).expect(204);
      await post(a.accessToken, `/users/${b.user.id}/block`).expect(204);
      await post(a.accessToken, `/users/${priv.user.id}/block`).expect(204);
      expect(await ctx.prisma.follow.count()).toBe(0);
      expect(await ctx.prisma.followRequest.count({ where: { status: 'PENDING' } })).toBe(0);
      await noMismatch();

      await get(b.accessToken, `/users/${a.user.id}`).expect(404);
      await get(a.accessToken, `/users/${b.user.id}`).expect(404);
      await post(b.accessToken, `/users/${a.user.id}/follow`).expect(404);
      const blocked = await post(a.accessToken, `/users/${b.user.id}/follow`).expect(403);
      expect(blocked.body.code).toBe('USER_BLOCKED');

      const mine = await get(a.accessToken, '/me/blocks').expect(200);
      expect(mine.body.items).toHaveLength(2);

      await del(a.accessToken, `/users/${b.user.id}/block`).expect(204);
      await del(a.accessToken, `/users/${b.user.id}/block`).expect(204);
      await get(b.accessToken, `/users/${a.user.id}`).expect(200);
      expect(await ctx.prisma.follow.count()).toBe(0);
    });

    it('cannot block yourself', async () => {
      const a = await mk();
      await post(a.accessToken, `/users/${a.user.id}/block`).expect(400);
    });
  });

  it('hides suspended and pending-deletion users from social endpoints', async () => {
    const [a, b] = [await mk(), await mk()];
    await ctx.prisma.user.update({
      where: { id: b.user.id },
      data: { status: 'PENDING_DELETION' },
    });
    await post(a.accessToken, `/users/${b.user.id}/follow`).expect(404);
    await get(a.accessToken, `/users/${b.user.id}/followers`).expect(404);
  });

  it('stays within a constant number of queries for user lists', async () => {
    const target = await mk();
    const viewer = await mk();
    const followers = await Promise.all(Array.from({ length: 12 }, () => mk()));
    await ctx.prisma.follow.createMany({
      data: followers.map((f) => ({ followerId: f.user.id, followingId: target.user.id })),
    });
    const count = await countQueries(() =>
      get(viewer.accessToken, `/users/${target.user.id}/followers?limit=12`).expect(200),
    );
    expect(count).toBeLessThan(14);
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
