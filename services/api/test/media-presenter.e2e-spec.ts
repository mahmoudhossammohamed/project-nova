import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { JOBS } from '@nova/shared-contracts';
import { createStorageProvider, storageConfigFromEnv, type StorageProvider } from '@nova/storage';
import { MaintenanceService } from '../src/common/maintenance';
import { MediaUrlService, STORAGE_PROVIDER } from '../src/common/media';
import {
  UserPresenter,
  userMeInclude,
  userProfileSelect,
  userSummarySelect,
} from '../src/common/presenters';
import { auth, createLoggedInUser, createUser } from './helpers/factories';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

/**
 * Wires the REAL `@nova/storage` local provider into the application (the other specs use an in-memory
 * fake) and checks that URL resolution, the presenter and account purge work against it.
 */
describe('MediaUrlService, UserPresenter and the real storage provider (e2e)', () => {
  let ctx: TestApp;
  let storage: StorageProvider;
  let media: MediaUrlService;
  let presenter: UserPresenter;
  let storageDir: string;

  beforeAll(async () => {
    await mkdir(join(process.cwd(), '.data'), { recursive: true });
    storageDir = await mkdtemp(join(process.cwd(), '.data', 'e2e-media-'));
    storage = createStorageProvider(
      storageConfigFromEnv({
        NODE_ENV: 'test',
        STORAGE_PROVIDER: 'local',
        STORAGE_LOCAL_DIR: storageDir,
        API_PUBLIC_URL: 'http://api.test',
        MEDIA_SIGNING_SECRET: process.env.MEDIA_SIGNING_SECRET,
      }),
    );
    ctx = await createTestApp({
      customize: (builder) => builder.overrideProvider(STORAGE_PROVIDER).useValue(storage),
    });
    media = ctx.get(MediaUrlService);
    presenter = ctx.get(UserPresenter);
  });
  afterAll(async () => {
    await ctx.close();
    await rm(storageDir, { recursive: true, force: true });
  });
  beforeEach(() => resetDb(ctx));

  describe('MediaUrlService', () => {
    it('maps null/empty keys to null and public keys to stable absolute URLs', async () => {
      expect(await media.url(null)).toBeNull();
      expect(await media.url('')).toBeNull();
      const url = await media.url('avatars/u1/a.jpg');
      expect(url).toMatch(/^http:\/\/api\.test\/.*avatars\/u1\/a\.jpg$/);
      expect(await media.url('avatars/u1/a.jpg')).toBe(url); // no signature → stable/cacheable
    });

    it('signs private keys with a short expiry and never exposes them as public URLs', async () => {
      const key = 'chat/c1/photo.jpg';
      const signed = await media.url(key);
      expect(() => storage.getPublicUrl(key)).toThrow(/private/);
      expect(signed).toMatch(/^http:\/\/api\.test\//);
      expect(signed).toMatch(/(sig|signature|expires)/i);
      expect(await media.url(key, 30)).not.toBe(signed);
    });

    it('resolves many keys at once, de-duplicated, skipping empties', async () => {
      const urls = await media.urls([
        'avatars/a/1.jpg',
        'avatars/a/1.jpg',
        null,
        undefined,
        'covers/a/2.jpg',
      ]);
      expect([...urls.keys()].sort()).toEqual(['avatars/a/1.jpg', 'covers/a/2.jpg']);
    });
  });

  describe('UserPresenter', () => {
    const load = async <T>(ids: string[], select: T) =>
      ctx.prisma.user.findMany({ where: { id: { in: ids } }, select: select as never });

    it('builds summaries with batched viewer relations and avatar URLs', async () => {
      const viewer = (await createUser(ctx)).user;
      const friend = (await createUser(ctx, { displayName: 'Friend' })).user;
      const stranger = (await createUser(ctx, { isPrivate: true })).user;
      const blocker = (await createUser(ctx)).user;
      await ctx.prisma.profile.update({
        where: { userId: friend.id },
        data: { avatarKey: `avatars/${friend.id}/me.jpg` },
      });
      await ctx.prisma.follow.createMany({
        data: [
          { followerId: viewer.id, followingId: friend.id },
          { followerId: friend.id, followingId: viewer.id },
        ],
      });
      await ctx.prisma.followRequest.create({
        data: { requesterId: viewer.id, targetId: stranger.id },
      });
      await ctx.prisma.block.create({ data: { blockerId: blocker.id, blockedId: viewer.id } });

      const rows = (await load([friend.id, stranger.id, blocker.id], userSummarySelect)) as never[];
      const ordered = [friend.id, stranger.id, blocker.id].map(
        (id) => (rows as Array<{ id: string }>).find((r) => r.id === id) as never,
      );
      const summaries = await presenter.toSummary(ordered, viewer.id);

      expect(summaries.map((s) => s.id)).toEqual([friend.id, stranger.id, blocker.id]);
      expect(summaries[0]).toMatchObject({
        displayName: 'Friend',
        isPrivate: false,
        viewer: { isFollowing: true, isFollowedBy: true, isMutual: true, isBlocked: false },
      });
      expect(summaries[0]?.avatarUrl).toContain(`avatars/${friend.id}/me.jpg`);
      expect(summaries[1]).toMatchObject({
        isPrivate: true,
        avatarUrl: null,
        viewer: { isFollowRequested: true, isFollowing: false },
      });
      expect(summaries[2]?.viewer?.isBlocked).toBe(true);
      expect(JSON.stringify(summaries)).not.toMatch(/passwordHash|email/);

      const anonymous = await presenter.toSummary(ordered, null);
      expect(anonymous.every((s) => s.viewer === undefined)).toBe(true);
    });

    it('uses a constant number of queries regardless of the list size', async () => {
      const viewer = (await createUser(ctx)).user;
      const others = await Promise.all(Array.from({ length: 8 }, () => createUser(ctx)));
      const rows = (await load(
        others.map((o) => o.user.id),
        userSummarySelect,
      )) as never[];
      const spies = [
        jest.spyOn(ctx.prisma.follow, 'findMany'),
        jest.spyOn(ctx.prisma.followRequest, 'findMany'),
        jest.spyOn(ctx.prisma.block, 'findMany'),
        jest.spyOn(ctx.prisma.user, 'findMany'),
      ];
      await presenter.toSummary(rows, viewer.id);
      for (const spy of spies) expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
      jest.restoreAllMocks();
    });

    it('limits the profile of a private account to its header for non-followers', async () => {
      const owner = (await createUser(ctx, { isPrivate: true })).user;
      const follower = (await createUser(ctx)).user;
      const stranger = (await createUser(ctx)).user;
      await ctx.prisma.profile.update({
        where: { userId: owner.id },
        data: {
          bio: 'hello',
          location: 'Cairo',
          website: 'https://example.org',
          skills: ['rust'],
          coverKey: `covers/${owner.id}/c.jpg`,
          socialLinks: [{ platform: 'github', url: 'https://github.com/x' }],
        },
      });
      await ctx.prisma.follow.create({ data: { followerId: follower.id, followingId: owner.id } });
      const [row] = (await load([owner.id], userProfileSelect)) as never[];

      const asStranger = await presenter.toProfileView(row, stranger.id);
      expect(asStranger).toMatchObject({
        canViewContent: false,
        bio: 'hello',
        coverUrl: null,
        location: null,
        website: null,
        skills: [],
        socialLinks: [],
      });
      const anonymous = await presenter.toProfileView(row, null);
      expect(anonymous.canViewContent).toBe(false);
      expect(anonymous.viewer).toBeUndefined();

      const asFollower = await presenter.toProfileView(row, follower.id);
      expect(asFollower).toMatchObject({
        canViewContent: true,
        location: 'Cairo',
        skills: ['rust'],
        socialLinks: [{ platform: 'github', url: 'https://github.com/x' }],
      });
      expect(asFollower.coverUrl).toContain(`covers/${owner.id}/c.jpg`);
      expect(await presenter.toProfileView(row, owner.id)).toMatchObject({ canViewContent: true });
    });

    it('shows mutual followers (active, unblocked) to the viewer', async () => {
      const target = (await createUser(ctx)).user;
      const viewer = (await createUser(ctx)).user;
      const mutual = (await createUser(ctx)).user;
      const banned = (await createUser(ctx, { status: 'BANNED' })).user;
      const unrelated = (await createUser(ctx)).user;
      await ctx.prisma.follow.createMany({
        data: [
          { followerId: viewer.id, followingId: mutual.id },
          { followerId: mutual.id, followingId: target.id },
          { followerId: viewer.id, followingId: banned.id },
          { followerId: banned.id, followingId: target.id },
          { followerId: unrelated.id, followingId: target.id },
        ],
      });
      const [row] = (await load([target.id], userProfileSelect)) as never[];
      const profile = await presenter.toProfileView(row, viewer.id);
      expect(profile.mutualFollowersCount).toBe(1);
      expect(profile.mutualFollowersPreview.map((u) => u.id)).toEqual([mutual.id]);
    });

    it('builds MeView with defaults merged into the notification preferences', async () => {
      const { user } = await createUser(ctx, { email: 'me@example.test' });
      await ctx.prisma.userSettings.update({
        where: { userId: user.id },
        data: { notificationPrefs: { likes: { push: false } } },
      });
      const [row] = (await ctx.prisma.user.findMany({
        where: { id: user.id },
        include: userMeInclude,
      })) as never[];
      const me = await presenter.toMeView(row);
      expect(me).toMatchObject({ email: 'me@example.test', emailVerified: true, role: 'USER' });
      expect(me.settings.notificationPrefs.likes.push).toBe(false);
      for (const prefs of Object.values(me.settings.notificationPrefs)) {
        expect(typeof prefs.inApp).toBe('boolean');
        expect(typeof prefs.push).toBe('boolean');
      }
    });
  });

  describe('against real files', () => {
    it('GET /me returns an absolute avatar URL and deleting the account removes the stored files', async () => {
      const { user, accessToken } = await createLoggedInUser(ctx);
      const key = `avatars/${user.id}/avatar.png`;
      await storage.put({ key, body: Buffer.from('png-bytes'), contentType: 'image/png' });
      await ctx.prisma.profile.update({ where: { userId: user.id }, data: { avatarKey: key } });

      const me = await auth(ctx.http.get('/api/v1/me'), accessToken).expect(200);
      expect(me.body.profile.avatarUrl).toMatch(/^http:\/\/api\.test\//);
      expect(me.body.profile.avatarUrl).toContain(key);
      expect(await readFile(join(storageDir, key), 'utf8')).toBe('png-bytes');

      await ctx.prisma.user.update({
        where: { id: user.id },
        data: { status: 'PENDING_DELETION', deletionScheduledAt: new Date(Date.now() - 1000) },
      });
      await ctx.get<MaintenanceService>(MaintenanceService).run(JOBS.DELETE_EXPIRED_ACCOUNTS);

      expect(await ctx.prisma.user.count({ where: { id: user.id } })).toBe(0);
      expect(await storage.head(key)).toEqual({ exists: false });
      await expect(readFile(join(storageDir, key))).rejects.toMatchObject({ code: 'ENOENT' });
    });
  });
});
