import { Injectable } from '@nestjs/common';
import { ErrorCode, hasPermission, Permission, type Page } from '@nova/shared-contracts';
import { AuditService } from '../../common/audit';
import type { AuthUser } from '../../common/auth';
import { ApiException } from '../../common/errors';
import { decodeCursor, encodeCursor, keysetQuery, toCursorPage } from '../../common/pagination';
import { FeaturePortsService } from '../../common/ports';
import { UserPresenter, type UserSummaryDto } from '../../common/presenters';
import { activeUnblockedUserWhere, VisibilityService } from '../../common/privacy';
import { PrismaService, Prisma } from '../../database';
import { ModerationStatus } from '../../generated/prisma/client';
import {
  COMMENT_MAX_LENGTH,
  type CommentLikeResultDto,
  type CommentListQueryDto,
  type CommentViewDto,
  type CreateCommentDto,
} from './dto/comment.dto';
import { extractMentions } from './mentions';
import { EventsService } from '../events/events.service';

const commentSelect = (viewerId: string | null) =>
  ({
    id: true,
    videoId: true,
    authorId: true,
    parentId: true,
    replyToUserId: true,
    body: true,
    likesCount: true,
    repliesCount: true,
    moderationStatus: true,
    createdAt: true,
    deletedAt: true,
    ...(viewerId ? { likes: { where: { userId: viewerId }, select: { userId: true } } } : {}),
  }) satisfies Prisma.CommentSelect;

type CommentRow = Prisma.CommentGetPayload<{ select: ReturnType<typeof commentSelect> }> & {
  likes?: Array<{ userId: string }>;
};

export type Viewer = Pick<AuthUser, 'id' | 'role'>;

interface TopCursor {
  l: number;
  t: number;
  i: string;
}

const isTopCursor = (value: unknown): TopCursor | null => {
  if (typeof value !== 'object' || value === null) return null;
  const { l, t, i } = value as Partial<TopCursor>;
  if (!Number.isInteger(l) || typeof t !== 'number' || !Number.isFinite(t)) return null;
  if (typeof i !== 'string' || i.length === 0 || i.length > 64) return null;
  return { l: l as number, t, i };
};

const MENTION_NOTIFICATION_CAP = 5;
const PREVIEW_LENGTH = 100;

/**
 * Comment threads: top-level comments with one level of replies. A deleted (or moderation-removed)
 * top-level comment that still has replies stays in the list as a tombstone (`isRemoved`, empty body) so
 * its replies remain reachable. Counters (`Video.commentsCount` = live comments incl. replies,
 * `Comment.repliesCount`, `Comment.likesCount`) change in the same transaction as the causing row.
 */
@Injectable()
export class CommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    private readonly presenter: UserPresenter,
    private readonly ports: FeaturePortsService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  // ────────────────────────────── reads ──────────────────────────────

  async listForVideo(
    videoId: string,
    query: CommentListQueryDto,
    viewer: Viewer | null,
  ): Promise<Page<CommentViewDto>> {
    const video = await this.findVisibleVideo(videoId, viewer?.id ?? null);
    const base: Prisma.CommentWhereInput = {
      AND: [{ videoId, parentId: null }, this.threadVisible(viewer?.id ?? null)],
    };
    const select = commentSelect(viewer?.id ?? null);

    if (query.sort === 'new') {
      const q = keysetQuery<Prisma.CommentWhereInput, Prisma.CommentOrderByWithRelationInput>({
        cursor: query.cursor,
        limit: query.limit,
      });
      const rows = await this.prisma.comment.findMany({
        where: { AND: [base, q.where] },
        orderBy: q.orderBy,
        take: q.take,
        select,
      });
      const page = toCursorPage(rows, q, (row) => ({ time: row.createdAt, id: row.id }));
      return {
        items: await this.toViews(page.items, viewer, video.authorId),
        nextCursor: page.nextCursor,
      };
    }

    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    let cursorWhere: Prisma.CommentWhereInput = {};
    if (query.cursor) {
      const { l, t, i } = decodeCursor(query.cursor, isTopCursor);
      const time = new Date(t);
      cursorWhere = {
        OR: [
          { likesCount: { lt: l } },
          { likesCount: l, createdAt: { lt: time } },
          { likesCount: l, createdAt: time, id: { lt: i } },
        ],
      };
    }
    const rows = await this.prisma.comment.findMany({
      where: { AND: [base, cursorWhere] },
      orderBy: [{ likesCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select,
    });
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const last = pageRows[pageRows.length - 1];
    return {
      items: await this.toViews(pageRows, viewer, video.authorId),
      nextCursor:
        hasMore && last
          ? encodeCursor({
              l: last.likesCount,
              t: last.createdAt.getTime(),
              i: last.id,
            } satisfies TopCursor)
          : null,
    };
  }

  async listReplies(
    commentId: string,
    query: { cursor?: string; limit?: number },
    viewer: Viewer | null,
  ): Promise<Page<CommentViewDto>> {
    const viewerId = viewer?.id ?? null;
    const parent = await this.prisma.comment.findFirst({
      where: { AND: [{ id: commentId, parentId: null }, this.threadVisible(viewerId)] },
      select: { id: true, video: { select: { authorId: true } } },
    });
    if (!parent) throw ApiException.notFound('Comment not found');

    const q = keysetQuery<Prisma.CommentWhereInput, Prisma.CommentOrderByWithRelationInput>({
      cursor: query.cursor,
      limit: query.limit,
      order: 'asc',
    });
    const rows = await this.prisma.comment.findMany({
      where: {
        AND: [{ parentId: commentId }, this.visibility.commentVisibleWhere(viewerId), q.where],
      },
      orderBy: q.orderBy,
      take: q.take,
      select: commentSelect(viewerId),
    });
    const page = toCursorPage(rows, q, (row) => ({ time: row.createdAt, id: row.id }));
    return {
      items: await this.toViews(page.items, viewer, parent.video.authorId),
      nextCursor: page.nextCursor,
    };
  }

  // ────────────────────────────── writes ──────────────────────────────

  async create(videoId: string, user: Viewer, dto: CreateCommentDto): Promise<CommentViewDto> {
    const body = dto.body.trim();
    if (body.length === 0 || body.length > COMMENT_MAX_LENGTH) {
      throw ApiException.validation([
        { field: 'body', message: `body must be 1-${COMMENT_MAX_LENGTH} characters` },
      ]);
    }
    const video = await this.findVisibleVideo(videoId, user.id, true);
    if (!video.allowComments && video.authorId !== user.id) {
      throw ApiException.forbidden('Comments are disabled for this video', ErrorCode.FORBIDDEN);
    }

    let topId: string | null = null;
    let replyToUserId: string | null = null;
    let repliedAuthorId: string | null = null;
    if (dto.parentId) {
      const parent = await this.prisma.comment.findFirst({
        where: {
          AND: [this.visibility.commentVisibleWhere(user.id), { id: dto.parentId, videoId }],
        },
        select: { id: true, parentId: true, authorId: true },
      });
      if (!parent) throw ApiException.notFound('Comment not found');
      topId = parent.parentId ?? parent.id;
      repliedAuthorId = parent.authorId;
      if (parent.parentId) replyToUserId = parent.authorId;
    }

    const comment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.comment.create({
        data: { videoId, authorId: user.id, parentId: topId, replyToUserId, body },
        select: commentSelect(user.id),
      });
      await tx.video.update({ where: { id: videoId }, data: { commentsCount: { increment: 1 } } });
      if (topId) {
        await tx.comment.update({ where: { id: topId }, data: { repliesCount: { increment: 1 } } });
      }
      return created;
    });
    this.events.emitServer({
      type: 'comment_created',
      userId: user.id,
      videoId,
      properties: { isReply: topId !== null },
    });

    await this.notifyCreated({
      commentId: comment.id,
      videoId,
      videoOwnerId: video.authorId,
      actorId: user.id,
      repliedAuthorId,
      topId,
      body,
    });
    const [view] = await this.toViews([comment], user, video.authorId);
    return view;
  }

  /** Author, video owner or a moderator (`content:remove`). Soft delete; idempotent only in effect (second call: 404). */
  async remove(commentId: string, user: Viewer, meta?: { ip?: string; userAgent?: string }) {
    const comment = await this.prisma.comment.findFirst({
      where: { id: commentId, deletedAt: null },
      select: {
        id: true,
        authorId: true,
        parentId: true,
        videoId: true,
        moderationStatus: true,
        video: { select: { authorId: true } },
      },
    });
    if (!comment) throw ApiException.notFound('Comment not found');
    const isModerator = hasPermission(user.role, Permission.CONTENT_REMOVE);
    const allowed =
      comment.authorId === user.id || comment.video.authorId === user.id || isModerator;
    if (!allowed) {
      const visible = await this.prisma.comment.count({
        where: { AND: [this.visibility.commentVisibleWhere(user.id), { id: commentId }] },
      });
      if (visible === 0) throw ApiException.notFound('Comment not found');
      throw ApiException.forbidden('You cannot delete this comment');
    }

    await this.prisma.$transaction(async (tx) => {
      const removed = await tx.comment.updateMany({
        where: { id: commentId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (removed.count === 0) return;
      // Comments removed by moderation were already taken out of the counters.
      if (comment.moderationStatus !== ModerationStatus.REMOVED) {
        await tx.$executeRaw`UPDATE videos SET "commentsCount" = GREATEST("commentsCount" - 1, 0)
          WHERE id = ${comment.videoId}::uuid`;
        if (comment.parentId) {
          await tx.$executeRaw`UPDATE comments SET "repliesCount" = GREATEST("repliesCount" - 1, 0)
            WHERE id = ${comment.parentId}::uuid`;
        }
      }
      if (comment.authorId !== user.id) {
        await this.audit.logWithin(tx, {
          actorId: user.id,
          actorRole: user.role,
          action:
            isModerator && comment.video.authorId !== user.id
              ? 'comment.remove.moderator'
              : 'comment.remove.owner',
          entityType: 'comment',
          entityId: commentId,
          metadata: { videoId: comment.videoId, authorId: comment.authorId },
          ip: meta?.ip,
          userAgent: meta?.userAgent,
        });
      }
    });
  }

  async like(commentId: string, userId: string): Promise<CommentLikeResultDto> {
    const comment = await this.findVisibleComment(commentId, userId);
    const result = await this.prisma.$transaction(async (tx) => {
      const created = await tx.commentLike.createMany({
        data: { userId, commentId },
        skipDuplicates: true,
      });
      if (created.count === 1) {
        const updated = await tx.comment.update({
          where: { id: commentId },
          data: { likesCount: { increment: 1 } },
          select: { likesCount: true },
        });
        return { created: true, likesCount: updated.likesCount };
      }
      const current = await tx.comment.findUniqueOrThrow({
        where: { id: commentId },
        select: { likesCount: true },
      });
      return { created: false, likesCount: current.likesCount };
    });
    if (result.created && comment.authorId !== userId) {
      await this.ports.notify({
        type: 'COMMENT_LIKE',
        recipientId: comment.authorId,
        actorId: userId,
        entityType: 'comment',
        entityId: commentId,
        data: { videoId: comment.videoId, commentId },
      });
    }
    return { liked: true, likesCount: result.likesCount };
  }

  async unlike(commentId: string, userId: string): Promise<CommentLikeResultDto> {
    await this.findVisibleComment(commentId, userId);
    const likesCount = await this.prisma.$transaction(async (tx) => {
      const removed = await tx.commentLike.deleteMany({ where: { userId, commentId } });
      if (removed.count === 1) {
        await tx.$executeRaw`UPDATE comments SET "likesCount" = GREATEST("likesCount" - 1, 0)
          WHERE id = ${commentId}::uuid`;
      }
      const current = await tx.comment.findUniqueOrThrow({
        where: { id: commentId },
        select: { likesCount: true },
      });
      return current.likesCount;
    });
    return { liked: false, likesCount };
  }

  /** Visibility check used by the report endpoint; returns the comment author. */
  async findReportable(commentId: string, userId: string): Promise<{ authorId: string }> {
    const comment = await this.findVisibleComment(commentId, userId);
    return { authorId: comment.authorId };
  }

  // ────────────────────────────── helpers ──────────────────────────────

  /** Live comments the viewer may see, plus tombstones of removed comments that still have replies. */
  private threadVisible(viewerId: string | null): Prisma.CommentWhereInput {
    return {
      OR: [
        this.visibility.commentVisibleWhere(viewerId),
        {
          AND: [
            { OR: [{ deletedAt: { not: null } }, { moderationStatus: ModerationStatus.REMOVED }] },
            { repliesCount: { gt: 0 } },
            { author: activeUnblockedUserWhere(viewerId) },
            { video: this.visibility.videoVisibleWhere(viewerId) },
          ],
        },
      ],
    };
  }

  private async findVisibleVideo(videoId: string, viewerId: string | null, _write = false) {
    const video = await this.prisma.video.findFirst({
      where: { AND: [this.visibility.videoVisibleWhere(viewerId), { id: videoId }] },
      select: { id: true, authorId: true, allowComments: true },
    });
    if (!video) throw ApiException.notFound('Video not found');
    return video;
  }

  private async findVisibleComment(commentId: string, viewerId: string) {
    const comment = await this.prisma.comment.findFirst({
      where: { AND: [this.visibility.commentVisibleWhere(viewerId), { id: commentId }] },
      select: { id: true, authorId: true, videoId: true },
    });
    if (!comment) throw ApiException.notFound('Comment not found');
    return comment;
  }

  /** Batch presenter: one user lookup (authors + reply targets) for the whole page. */
  async toViews(
    rows: CommentRow[],
    viewer: Viewer | null,
    videoOwnerId: string,
  ): Promise<CommentViewDto[]> {
    if (rows.length === 0) return [];
    const ids = new Set<string>();
    for (const row of rows) {
      ids.add(row.authorId);
      if (row.replyToUserId) ids.add(row.replyToUserId);
    }
    const summaries = await this.presenter.summariesByIds([...ids], viewer?.id ?? null);
    const byId = new Map<string, UserSummaryDto>(summaries.map((s) => [s.id, s]));
    const canModerate = viewer ? hasPermission(viewer.role, Permission.CONTENT_REMOVE) : false;

    return rows.flatMap((row): CommentViewDto[] => {
      const author = byId.get(row.authorId);
      if (!author) return [];
      const removed = row.deletedAt !== null || row.moderationStatus === ModerationStatus.REMOVED;
      const replyTo = row.replyToUserId ? (byId.get(row.replyToUserId) ?? null) : null;
      return [
        {
          id: row.id,
          videoId: row.videoId,
          author,
          parentId: row.parentId,
          replyTo: removed || replyTo?.viewer?.isBlocked ? null : replyTo,
          body: removed ? '' : row.body,
          likesCount: removed ? 0 : row.likesCount,
          repliesCount: row.repliesCount,
          createdAt: row.createdAt.toISOString(),
          isRemoved: removed,
          viewer: {
            liked: !removed && (row.likes?.length ?? 0) > 0,
            canDelete:
              !removed &&
              !!viewer &&
              (row.authorId === viewer.id || videoOwnerId === viewer.id || canModerate),
          },
        },
      ];
    });
  }

  /** At most one notification per recipient: reply > mention > comment on the video. */
  private async notifyCreated(input: {
    commentId: string;
    videoId: string;
    videoOwnerId: string;
    actorId: string;
    repliedAuthorId: string | null;
    topId: string | null;
    body: string;
  }): Promise<void> {
    const { commentId, videoId, actorId, body } = input;
    const base = { actorId, entityType: 'comment', entityId: commentId } as const;
    const data = { videoId, commentId, preview: body.slice(0, PREVIEW_LENGTH) };
    const events = new Map<string, Parameters<FeaturePortsService['notify']>[0]>();

    if (input.repliedAuthorId && input.repliedAuthorId !== actorId) {
      events.set(input.repliedAuthorId, {
        ...base,
        type: 'COMMENT_REPLY',
        recipientId: input.repliedAuthorId,
        data: { ...data, parentId: input.topId },
      });
    }
    for (const recipientId of await this.mentionRecipients(body, actorId, videoId)) {
      if (!events.has(recipientId)) {
        events.set(recipientId, { ...base, type: 'MENTION', recipientId, data });
      }
    }
    if (input.videoOwnerId !== actorId && !events.has(input.videoOwnerId)) {
      events.set(input.videoOwnerId, {
        ...base,
        type: 'COMMENT',
        recipientId: input.videoOwnerId,
        data,
      });
    }
    await this.ports.notifyAll([...events.values()]);
  }

  /** Mentioned users that exist, are not blocked either way with the author and can see the video. */
  private async mentionRecipients(
    body: string,
    actorId: string,
    videoId: string,
  ): Promise<string[]> {
    const usernames = extractMentions(body);
    if (usernames.length === 0) return [];
    const users = await this.prisma.user.findMany({
      where: {
        AND: [this.visibility.userVisibleWhere(actorId), { username: { in: usernames } }],
      },
      select: { id: true },
      take: MENTION_NOTIFICATION_CAP,
    });
    const candidates = users.map((u) => u.id).filter((id) => id !== actorId);
    const visible = await Promise.all(
      candidates.map(async (id) => {
        const count = await this.prisma.video.count({
          where: { AND: [this.visibility.videoVisibleWhere(id), { id: videoId }] },
        });
        return count > 0 ? id : null;
      }),
    );
    return visible.filter((id): id is string => id !== null);
  }
}
