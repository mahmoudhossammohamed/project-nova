import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database';
import { userMeInclude, UserPresenter } from '../../common/presenters';
import type { DataExportDto } from './dto/data-export.dto';

/** Maximum rows per collection in the export (the response states when a collection was truncated). */
export const DATA_EXPORT_LIMITS = {
  videos: 500,
  comments: 1000,
  likes: 1000,
  relations: 1000,
} as const;

/**
 * `GET /me/data-export`: the caller's own data as one bounded JSON document. Only data the user
 * authored or controls is included – other people's content (e.g. messages they sent to the user) is not;
 * messages appear as a count only.
 */
@Injectable()
export class DataExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly presenter: UserPresenter,
  ) {}

  async export(userId: string): Promise<DataExportDto> {
    const limits = DATA_EXPORT_LIMITS;
    const [user, videos, comments, videoLikes, following, followers, blocks, counts] =
      await Promise.all([
        this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: userMeInclude }),
        this.prisma.video.findMany({
          where: { authorId: userId, deletedAt: null },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: limits.videos + 1,
          select: {
            id: true,
            caption: true,
            description: true,
            visibility: true,
            processingStatus: true,
            moderationStatus: true,
            publishedAt: true,
            createdAt: true,
            viewsCount: true,
            likesCount: true,
            commentsCount: true,
            sharesCount: true,
            savesCount: true,
          },
        }),
        this.prisma.comment.findMany({
          where: { authorId: userId, deletedAt: null },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: limits.comments + 1,
          select: { id: true, videoId: true, parentId: true, body: true, createdAt: true },
        }),
        this.prisma.videoLike.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          take: limits.likes + 1,
          select: { videoId: true, createdAt: true },
        }),
        this.prisma.follow.findMany({
          where: { followerId: userId },
          orderBy: { createdAt: 'desc' },
          take: limits.relations + 1,
          select: { createdAt: true, following: { select: { id: true, username: true } } },
        }),
        this.prisma.follow.findMany({
          where: { followingId: userId },
          orderBy: { createdAt: 'desc' },
          take: limits.relations + 1,
          select: { createdAt: true, follower: { select: { id: true, username: true } } },
        }),
        this.prisma.block.findMany({
          where: { blockerId: userId },
          orderBy: { createdAt: 'desc' },
          take: limits.relations + 1,
          select: { createdAt: true, blocked: { select: { id: true, username: true } } },
        }),
        this.counts(userId),
      ]);

    const cap = <T>(rows: T[], limit: number): { items: T[]; truncated: boolean } => ({
      items: rows.slice(0, limit),
      truncated: rows.length > limit,
    });
    const v = cap(videos, limits.videos);
    const c = cap(comments, limits.comments);
    const l = cap(videoLikes, limits.likes);
    const fg = cap(following, limits.relations);
    const fr = cap(followers, limits.relations);
    const b = cap(blocks, limits.relations);
    const me = await this.presenter.toMeView(user);
    const [identities, activeSessions] = await Promise.all([
      this.prisma.oAuthIdentity.findMany({ where: { userId }, select: { provider: true } }),
      this.prisma.refreshToken
        .findMany({
          where: { userId, revokedAt: null, replacedById: null, expiresAt: { gt: new Date() } },
          select: { id: true },
        })
        .then((rows) => rows.length),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      formatVersion: 1,
      account: {
        id: me.id,
        email: me.email,
        username: me.username,
        role: me.role,
        status: me.status,
        emailVerified: me.emailVerified,
        isPrivate: me.isPrivate,
        isVerified: me.isVerified,
        createdAt: me.createdAt,
      },
      profile: me.profile,
      settings: me.settings,
      security: {
        phoneVerified: me.phoneVerified,
        phoneMasked: me.phoneMasked,
        mfaEnabled: me.mfaEnabled,
        accountType: me.accountType,
        linkedProviders: identities.map((identity) => identity.provider),
        activeSessions,
      },
      counts,
      videos: v.items.map((video) => ({
        ...video,
        publishedAt: video.publishedAt?.toISOString() ?? null,
        createdAt: video.createdAt.toISOString(),
      })),
      comments: c.items.map((comment) => ({
        ...comment,
        createdAt: comment.createdAt.toISOString(),
      })),
      likedVideos: l.items.map((like) => ({
        videoId: like.videoId,
        createdAt: like.createdAt.toISOString(),
      })),
      following: fg.items.map((f) => ({ ...f.following, since: f.createdAt.toISOString() })),
      followers: fr.items.map((f) => ({ ...f.follower, since: f.createdAt.toISOString() })),
      blockedUsers: b.items.map((x) => ({ ...x.blocked, since: x.createdAt.toISOString() })),
      truncated: {
        videos: v.truncated,
        comments: c.truncated,
        likedVideos: l.truncated,
        following: fg.truncated,
        followers: fr.truncated,
        blockedUsers: b.truncated,
      },
    };
  }

  private async counts(userId: string): Promise<DataExportDto['counts']> {
    const [
      videos,
      comments,
      videoLikes,
      videoSaves,
      following,
      followers,
      blocks,
      messagesSent,
      projects,
      stories,
    ] = await Promise.all([
      this.prisma.video.count({ where: { authorId: userId, deletedAt: null } }),
      this.prisma.comment.count({ where: { authorId: userId, deletedAt: null } }),
      this.prisma.videoLike.count({ where: { userId } }),
      this.prisma.videoSave.count({ where: { userId } }),
      this.prisma.follow.count({ where: { followerId: userId } }),
      this.prisma.follow.count({ where: { followingId: userId } }),
      this.prisma.block.count({ where: { blockerId: userId } }),
      this.prisma.message.count({ where: { senderId: userId } }),
      this.prisma.project.count({ where: { ownerId: userId, deletedAt: null } }),
      this.prisma.story.count({ where: { authorId: userId } }),
    ]);
    return {
      videos,
      comments,
      videoLikes,
      videoSaves,
      following,
      followers,
      blocks,
      messagesSent,
      projects,
      stories,
    };
  }
}
