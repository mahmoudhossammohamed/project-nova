import {
  FollowRequestStatus,
  ModerationStatus,
  ProcessingStatus,
  StoryMediaType,
  UserStatus,
  Visibility,
} from '../src/generated/prisma/client';
import { RelationshipsService } from '../src/common/privacy/relationships.service';
import { VisibilityService } from '../src/common/privacy/visibility.service';
import { createUser } from './helpers/factories';
import { createTestApp, resetDb, type TestApp } from './helpers/test-app';

/**
 * Exercises the privacy rules of docs/architecture/PRIVACY_AND_VISIBILITY.md against PostgreSQL:
 * every `*Where` builder is evaluated by the real database, never by mocks.
 */
describe('Visibility & relationships (e2e)', () => {
  let ctx: TestApp;
  let visibility: VisibilityService;
  let relationships: RelationshipsService;

  beforeAll(async () => {
    ctx = await createTestApp();
    visibility = ctx.get(VisibilityService);
    relationships = ctx.get(RelationshipsService);
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  const user = async (options: Parameters<typeof createUser>[1] = {}) =>
    (await createUser(ctx, options)).user;

  const follow = (followerId: string, followingId: string) =>
    ctx.prisma.follow.create({ data: { followerId, followingId } });
  const block = (blockerId: string, blockedId: string) =>
    ctx.prisma.block.create({ data: { blockerId, blockedId } });

  const video = (
    authorId: string,
    caption: string,
    overrides: Partial<Parameters<typeof ctx.prisma.video.create>[0]['data']> = {},
  ) =>
    ctx.prisma.video.create({
      data: {
        authorId,
        caption,
        visibility: Visibility.PUBLIC,
        processingStatus: ProcessingStatus.READY,
        publishedAt: new Date(),
        ...overrides,
      } as never,
    });

  const visibleVideos = async (viewerId: string | null) =>
    (
      await ctx.prisma.video.findMany({
        where: visibility.videoVisibleWhere(viewerId),
        select: { caption: true },
        orderBy: { caption: 'asc' },
      })
    ).map((v) => v.caption);

  describe('videoVisibleWhere', () => {
    it('applies lifecycle, moderation and audience rules for each kind of viewer', async () => {
      const author = await user();
      const follower = await user();
      const stranger = await user();
      await follow(follower.id, author.id);

      await video(author.id, 'public');
      await video(author.id, 'followers', { visibility: Visibility.FOLLOWERS });
      await video(author.id, 'private', { visibility: Visibility.PRIVATE });
      await video(author.id, 'draft', { publishedAt: null });
      await video(author.id, 'processing', { processingStatus: ProcessingStatus.PROCESSING });
      await video(author.id, 'failed', { processingStatus: ProcessingStatus.FAILED });
      await video(author.id, 'pending-review', {
        moderationStatus: ModerationStatus.PENDING_REVIEW,
      });
      await video(author.id, 'removed', { moderationStatus: ModerationStatus.REMOVED });
      await video(author.id, 'deleted', { deletedAt: new Date() });

      expect(await visibleVideos(null)).toEqual(['public']);
      expect(await visibleVideos(stranger.id)).toEqual(['public']);
      expect(await visibleVideos(follower.id)).toEqual(['followers', 'public']);
      expect(await visibleVideos(author.id)).toEqual(['followers', 'private', 'public']);
    });

    it('private accounts expose even PUBLIC videos only to accepted followers and themself', async () => {
      const owner = await user({ isPrivate: true });
      const follower = await user();
      const requester = await user();
      const stranger = await user();
      await follow(follower.id, owner.id);
      await ctx.prisma.followRequest.create({
        data: {
          requesterId: requester.id,
          targetId: owner.id,
          status: FollowRequestStatus.PENDING,
        },
      });
      await video(owner.id, 'public-of-private');
      await video(owner.id, 'followers-of-private', { visibility: Visibility.FOLLOWERS });
      await video(owner.id, 'private-of-private', { visibility: Visibility.PRIVATE });

      expect(await visibleVideos(null)).toEqual([]);
      expect(await visibleVideos(stranger.id)).toEqual([]);
      expect(await visibleVideos(requester.id)).toEqual([]);
      expect(await visibleVideos(follower.id)).toEqual([
        'followers-of-private',
        'public-of-private',
      ]);
      expect(await visibleVideos(owner.id)).toEqual([
        'followers-of-private',
        'private-of-private',
        'public-of-private',
      ]);
    });

    it('hides content in both block directions, even from followers', async () => {
      const author = await user();
      const blockedByAuthor = await user();
      const blockerOfAuthor = await user();
      const bystander = await user();
      await follow(blockedByAuthor.id, author.id);
      await follow(blockerOfAuthor.id, author.id);
      await block(author.id, blockedByAuthor.id);
      await block(blockerOfAuthor.id, author.id);
      await video(author.id, 'public');
      await video(author.id, 'followers', { visibility: Visibility.FOLLOWERS });

      expect(await visibleVideos(blockedByAuthor.id)).toEqual([]);
      expect(await visibleVideos(blockerOfAuthor.id)).toEqual([]);
      expect(await visibleVideos(bystander.id)).toEqual(['public']);
      expect(await visibleVideos(null)).toEqual(['public']);
    });

    it.each([
      UserStatus.SUSPENDED,
      UserStatus.BANNED,
      UserStatus.PENDING_DELETION,
      UserStatus.DELETED,
    ])('hides content of %s authors from everybody (the author included)', async (status) => {
      const author = await user({ status });
      const follower = await user();
      await follow(follower.id, author.id);
      await video(author.id, 'public');

      expect(await visibleVideos(null)).toEqual([]);
      expect(await visibleVideos(follower.id)).toEqual([]);
      expect(await visibleVideos(author.id)).toEqual([]);
    });

    it('videoOwnerWhere shows drafts and processing videos but not deleted or removed ones', async () => {
      const author = await user();
      const other = await user();
      await video(author.id, 'draft', { publishedAt: null });
      await video(author.id, 'processing', { processingStatus: ProcessingStatus.PROCESSING });
      await video(author.id, 'removed', { moderationStatus: ModerationStatus.REMOVED });
      await video(author.id, 'deleted', { deletedAt: new Date() });
      await video(other.id, 'foreign');
      const rows = await ctx.prisma.video.findMany({
        where: visibility.videoOwnerWhere(author.id),
        select: { caption: true },
        orderBy: { caption: 'asc' },
      });
      expect(rows.map((r) => r.caption)).toEqual(['draft', 'processing']);
    });

    it('videoAudienceWhere ignores lifecycle conditions', async () => {
      const author = await user();
      const stranger = await user();
      await video(author.id, 'draft-public', { publishedAt: null });
      await video(author.id, 'draft-followers', {
        publishedAt: null,
        visibility: Visibility.FOLLOWERS,
      });
      const rows = await ctx.prisma.video.findMany({
        where: visibility.videoAudienceWhere(stranger.id),
        select: { caption: true },
      });
      expect(rows.map((r) => r.caption)).toEqual(['draft-public']);
    });

    it('combines safely with other filters using AND', async () => {
      const author = await user();
      await video(author.id, 'alpha');
      await video(author.id, 'beta');
      const rows = await ctx.prisma.video.findMany({
        where: { AND: [visibility.videoVisibleWhere(null), { caption: 'beta' }] },
      });
      expect(rows).toHaveLength(1);
    });
  });

  describe('projectVisibleWhere', () => {
    const project = (ownerId: string, name: string, data: Record<string, unknown> = {}) =>
      ctx.prisma.project.create({ data: { ownerId, name, ...data } as never });
    const visibleProjects = async (viewerId: string | null) =>
      (
        await ctx.prisma.project.findMany({
          where: visibility.projectVisibleWhere(viewerId),
          select: { name: true },
          orderBy: { name: 'asc' },
        })
      ).map((p) => p.name);

    it('follows the same audience rules, plus soft deletion and moderation', async () => {
      const owner = await user();
      const privateOwner = await user({ isPrivate: true });
      const follower = await user();
      const stranger = await user();
      const blocked = await user();
      await follow(follower.id, owner.id);
      await follow(follower.id, privateOwner.id);
      await block(owner.id, blocked.id);
      await project(owner.id, 'public');
      await project(owner.id, 'followers', { visibility: Visibility.FOLLOWERS });
      await project(owner.id, 'private', { visibility: Visibility.PRIVATE });
      await project(owner.id, 'deleted', { deletedAt: new Date() });
      await project(owner.id, 'removed', { moderationStatus: ModerationStatus.REMOVED });
      await project(privateOwner.id, 'of-private-account');

      expect(await visibleProjects(null)).toEqual(['public']);
      expect(await visibleProjects(stranger.id)).toEqual(['public']);
      expect(await visibleProjects(blocked.id)).toEqual([]);
      expect(await visibleProjects(follower.id)).toEqual([
        'followers',
        'of-private-account',
        'public',
      ]);
      expect(await visibleProjects(owner.id)).toEqual(['followers', 'private', 'public']);
    });
  });

  describe('storyVisibleWhere', () => {
    const story = (authorId: string, caption: string, data: Record<string, unknown> = {}) =>
      ctx.prisma.story.create({
        data: {
          authorId,
          caption,
          mediaType: StoryMediaType.IMAGE,
          mediaKey: `stories/${authorId}/${caption}.jpg`,
          visibility: Visibility.PUBLIC,
          expiresAt: new Date(Date.now() + 3_600_000),
          ...data,
        } as never,
      });
    const visibleStories = async (viewerId: string | null, now?: Date) =>
      (
        await ctx.prisma.story.findMany({
          where: visibility.storyVisibleWhere(viewerId, now),
          select: { caption: true },
          orderBy: { caption: 'asc' },
        })
      ).map((s) => s.caption);

    it('hides expired, unprocessed and removed stories and honours audiences', async () => {
      const author = await user();
      const follower = await user();
      const stranger = await user();
      await follow(follower.id, author.id);
      await story(author.id, 'public');
      await story(author.id, 'followers', { visibility: Visibility.FOLLOWERS });
      await story(author.id, 'private', { visibility: Visibility.PRIVATE });
      await story(author.id, 'expired', { expiresAt: new Date(Date.now() - 1000) });
      await story(author.id, 'processing', { processingStatus: ProcessingStatus.PROCESSING });
      await story(author.id, 'removed', { moderationStatus: ModerationStatus.REMOVED });

      expect(await visibleStories(null)).toEqual(['public']);
      expect(await visibleStories(stranger.id)).toEqual(['public']);
      expect(await visibleStories(follower.id)).toEqual(['followers', 'public']);
      expect(await visibleStories(author.id)).toEqual(['followers', 'private', 'public']);
    });

    it('evaluates expiry against the supplied clock', async () => {
      const author = await user();
      await story(author.id, 'soon', { expiresAt: new Date('2030-01-01T00:00:00Z') });
      expect(await visibleStories(null, new Date('2029-12-31T23:59:59Z'))).toEqual(['soon']);
      expect(await visibleStories(null, new Date('2030-01-01T00:00:00Z'))).toEqual([]);
    });
  });

  describe('commentVisibleWhere', () => {
    it('requires a visible parent video, an active unblocked author and honours moderation', async () => {
      const videoAuthor = await user();
      const privateVideoAuthor = await user({ isPrivate: true });
      const commenter = await user();
      const viewer = await user();
      const blockedCommenter = await user();
      const suspendedCommenter = await user({ status: UserStatus.SUSPENDED });
      await block(viewer.id, blockedCommenter.id);

      const publicVideo = await video(videoAuthor.id, 'v-public');
      const hiddenVideo = await video(videoAuthor.id, 'v-private', {
        visibility: Visibility.PRIVATE,
      });
      const privateAccountVideo = await video(privateVideoAuthor.id, 'v-private-account');

      const comment = (
        videoId: string,
        authorId: string,
        body: string,
        data: Record<string, unknown> = {},
      ) => ctx.prisma.comment.create({ data: { videoId, authorId, body, ...data } as never });
      await comment(publicVideo.id, commenter.id, 'ok');
      await comment(publicVideo.id, commenter.id, 'deleted', { deletedAt: new Date() });
      await comment(publicVideo.id, commenter.id, 'removed', {
        moderationStatus: ModerationStatus.REMOVED,
      });
      await comment(publicVideo.id, commenter.id, 'pending', {
        moderationStatus: ModerationStatus.PENDING_REVIEW,
      });
      await comment(publicVideo.id, blockedCommenter.id, 'from-blocked');
      await comment(publicVideo.id, suspendedCommenter.id, 'from-suspended');
      await comment(hiddenVideo.id, commenter.id, 'on-private-video');
      await comment(privateAccountVideo.id, commenter.id, 'on-private-account-video');

      const visibleComments = async (viewerId: string | null) =>
        (
          await ctx.prisma.comment.findMany({
            where: visibility.commentVisibleWhere(viewerId),
            select: { body: true },
            orderBy: { body: 'asc' },
          })
        ).map((c) => c.body);

      expect(await visibleComments(null)).toEqual(['from-blocked', 'ok']);
      expect(await visibleComments(viewer.id)).toEqual(['ok']);
      // The commenter sees their own comment that awaits review – and nothing under invisible videos.
      expect(await visibleComments(commenter.id)).toEqual(['from-blocked', 'ok', 'pending']);
    });
  });

  describe('userVisibleWhere / getUserAccess / canViewUserContent', () => {
    it('lists ACTIVE users that are not blocked either way (private accounts included)', async () => {
      const viewer = await user({ username: 'viewer' });
      await user({ username: 'active' });
      await user({ username: 'private', isPrivate: true });
      await user({ username: 'banned', status: UserStatus.BANNED });
      await user({ username: 'pending', status: UserStatus.PENDING_DELETION });
      const blockedByViewer = await user({ username: 'blockedbyviewer' });
      const blockerOfViewer = await user({ username: 'blockerofviewer' });
      await block(viewer.id, blockedByViewer.id);
      await block(blockerOfViewer.id, viewer.id);

      const names = async (viewerId: string | null) =>
        (
          await ctx.prisma.user.findMany({
            where: visibility.userVisibleWhere(viewerId),
            select: { username: true },
            orderBy: { username: 'asc' },
          })
        ).map((u) => u.username);

      expect(await names(viewer.id)).toEqual(['active', 'private', 'viewer']);
      expect(await names(null)).toEqual([
        'active',
        'blockedbyviewer',
        'blockerofviewer',
        'private',
        'viewer',
      ]);
    });

    it('decides profile access from the database state', async () => {
      const viewer = await user();
      const publicUser = await user();
      const privateUser = await user({ isPrivate: true });
      const blocked = await user();
      const suspended = await user({ status: UserStatus.SUSPENDED });
      await block(blocked.id, viewer.id);

      expect(await visibility.getUserAccess(viewer.id, viewer)).toBe('SELF');
      expect(await visibility.getUserAccess(viewer.id, publicUser)).toBe('ALLOWED');
      expect(await visibility.getUserAccess(viewer.id, privateUser)).toBe('PRIVATE');
      expect(await visibility.getUserAccess(viewer.id, blocked)).toBe('BLOCKED');
      expect(await visibility.getUserAccess(viewer.id, suspended)).toBe('UNAVAILABLE');
      expect(await visibility.getUserAccess(null, privateUser)).toBe('PRIVATE');

      expect(await visibility.canViewUserContent(viewer.id, privateUser)).toBe(false);
      await follow(viewer.id, privateUser.id);
      expect(await visibility.canViewUserContent(viewer.id, privateUser)).toBe(true);
      expect(await visibility.canViewUserContent(viewer.id, blocked)).toBe(false);
    });
  });

  describe('RelationshipsService', () => {
    it('resolves relations for many users with a constant number of queries', async () => {
      const viewer = await user();
      const [a, b, c, d, e] = await Promise.all([user(), user(), user(), user(), user()]);
      await follow(viewer.id, a!.id);
      await follow(a!.id, viewer.id);
      await follow(b!.id, viewer.id);
      await ctx.prisma.followRequest.create({
        data: { requesterId: viewer.id, targetId: c!.id, status: FollowRequestStatus.PENDING },
      });
      await ctx.prisma.followRequest.create({
        data: { requesterId: viewer.id, targetId: e!.id, status: FollowRequestStatus.REJECTED },
      });
      await block(viewer.id, d!.id);

      const spies = [
        jest.spyOn(ctx.prisma.follow, 'findMany'),
        jest.spyOn(ctx.prisma.followRequest, 'findMany'),
        jest.spyOn(ctx.prisma.block, 'findMany'),
      ];

      const relations = await relationships.getRelations(viewer.id, [
        a!.id,
        b!.id,
        c!.id,
        d!.id,
        e!.id,
        viewer.id,
        a!.id,
      ]);

      expect(relations.get(a!.id)).toEqual({
        isFollowing: true,
        isFollowedBy: true,
        isFollowRequested: false,
        isBlocked: false,
        isMutual: true,
      });
      expect(relations.get(b!.id)).toMatchObject({
        isFollowing: false,
        isFollowedBy: true,
        isMutual: false,
      });
      expect(relations.get(c!.id)).toMatchObject({ isFollowRequested: true, isFollowing: false });
      expect(relations.get(d!.id)).toMatchObject({ isBlocked: true });
      // Only PENDING requests count.
      expect(relations.get(e!.id)?.isFollowRequested).toBe(false);
      expect(relations.get(viewer.id)).toMatchObject({ isFollowing: false, isBlocked: false });
      expect(relations.size).toBe(6);
      // One query per relation kind, no matter how many users are asked about.
      for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1);
      jest.restoreAllMocks();
    });

    it('reports a block from either side', async () => {
      const a = await user();
      const b = await user();
      const c = await user();
      await block(a.id, b.id);

      expect((await relationships.getRelation(a.id, b.id)).isBlocked).toBe(true);
      expect((await relationships.getRelation(b.id, a.id)).isBlocked).toBe(true);
      expect((await relationships.getRelation(c.id, a.id)).isBlocked).toBe(false);
      expect(await relationships.isBlockedEitherWay(a.id, b.id)).toBe(true);
      expect(await relationships.isBlockedEitherWay(b.id, a.id)).toBe(true);
      expect(await relationships.isBlockedEitherWay(a.id, c.id)).toBe(false);
      expect(await relationships.isBlockedEitherWay(a.id, a.id)).toBe(false);
    });

    it('returns all-false relations for anonymous viewers and empty inputs', async () => {
      const a = await user();
      expect((await relationships.getRelation(null, a.id)).isFollowing).toBe(false);
      expect((await relationships.getRelations(a.id, [])).size).toBe(0);
    });

    it('caches blocked ids for a short time and refreshes after invalidation', async () => {
      const a = await user();
      const b = await user();
      const c = await user();
      expect(await relationships.getBlockedUserIds(a.id)).toEqual([]);

      await block(a.id, b.id);
      await block(c.id, a.id);
      expect(await relationships.getBlockedUserIds(a.id)).toEqual([]); // still cached

      await relationships.invalidateBlockCache(a.id, b.id, c.id);
      expect((await relationships.getBlockedUserIds(a.id)).sort()).toEqual([b.id, c.id].sort());
      expect(await relationships.getBlockedUserIds(b.id)).toEqual([a.id]);
    });

    it('isFollowing only counts accepted follows in the given direction', async () => {
      const a = await user();
      const b = await user();
      await follow(a.id, b.id);
      expect(await relationships.isFollowing(a.id, b.id)).toBe(true);
      expect(await relationships.isFollowing(b.id, a.id)).toBe(false);
      expect(await relationships.isFollowing(a.id, a.id)).toBe(false);
    });
  });
});
