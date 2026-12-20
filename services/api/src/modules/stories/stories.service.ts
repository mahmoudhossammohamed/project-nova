import { Injectable, Logger } from '@nestjs/common';
import {
  JOBS,
  QUEUES,
  type Page,
  type ProcessStoryJobData,
  type StoryProcessingResult,
} from '@nova/shared-contracts';
import { ApiException } from '../../common/errors';
import { MediaUrlService } from '../../common/media';
import { keysetQuery, toCursorPage } from '../../common/pagination';
import { FeaturePortsService } from '../../common/ports';
import type { ReportInputDto } from '../../common/ports/report.dto';
import { UserPresenter, userSummarySelect, type UserSummaryDto } from '../../common/presenters';
import { QueuesService } from '../../common/queues';
import { VisibilityService } from '../../common/privacy';
import { Prisma, PrismaService } from '../../database';
import {
  MediaPurpose,
  ModerationStatus,
  ProcessingStatus,
  ReportTargetType,
  StoryMediaType,
  Visibility,
} from '../../generated/prisma/client';
import { MediaAssetsService } from '../media';
import type {
  CreateStoryDto,
  StoryGroupDto,
  StoryViewDto,
  StoryViewerDto,
} from './dto/stories.dto';

export const STORY_TTL_MS = 24 * 60 * 60 * 1000;
export const STORY_MAX_SECONDS = 60;
const FEED_STORY_CAP = 500;
const FEED_GROUP_CAP = 100;

const storySelect = {
  id: true,
  authorId: true,
  mediaType: true,
  mediaKey: true,
  thumbnailKey: true,
  durationMs: true,
  caption: true,
  visibility: true,
  processingStatus: true,
  viewsCount: true,
  expiresAt: true,
  createdAt: true,
  author: { select: userSummarySelect },
} satisfies Prisma.StorySelect;
type StoryRow = Prisma.StoryGetPayload<{ select: typeof storySelect }>;

@Injectable()
export class StoriesService {
  private readonly logger = new Logger(StoriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    private readonly users: UserPresenter,
    private readonly media: MediaUrlService,
    private readonly assets: MediaAssetsService,
    private readonly queues: QueuesService,
    private readonly ports: FeaturePortsService,
  ) {}

  /** What the viewer may see of ONE author's stories (the owner also sees their own pending/private ones). */
  private visibleWhere(viewerId: string, authorId?: string): Prisma.StoryWhereInput {
    const now = new Date();
    const others = this.visibility.storyVisibleWhere(viewerId, now);
    const own: Prisma.StoryWhereInput = {
      authorId: viewerId,
      expiresAt: { gt: now },
      moderationStatus: { not: ModerationStatus.REMOVED },
      processingStatus: { not: ProcessingStatus.FAILED },
    };
    return { AND: [{ OR: [own, others] }, ...(authorId ? [{ authorId }] : [])] };
  }

  async create(userId: string, dto: CreateStoryDto): Promise<StoryViewDto> {
    const expiresAt = new Date(Date.now() + STORY_TTL_MS);
    const story = await this.prisma.$transaction(async (tx) => {
      const asset = await this.assets.claim(userId, dto.uploadId, MediaPurpose.STORY_MEDIA, tx);
      const isVideo = asset.mimeType.startsWith('video/');
      if ((dto.mediaType === StoryMediaType.VIDEO) !== isVideo) {
        throw ApiException.validation([
          { field: 'mediaType', message: 'mediaType does not match the uploaded file' },
        ]);
      }
      return tx.story.create({
        data: {
          authorId: userId,
          mediaType: dto.mediaType,
          mediaKey: asset.key,
          caption: dto.caption ?? null,
          visibility: dto.visibility ?? Visibility.FOLLOWERS,
          processingStatus: ProcessingStatus.PROCESSING,
          expiresAt,
        },
        select: storySelect,
      });
    });
    const job: ProcessStoryJobData = {
      storyId: story.id,
      sourceKey: story.mediaKey,
      mediaType: dto.mediaType,
      maxDurationSeconds: STORY_MAX_SECONDS,
    };
    try {
      await this.queues.add(QUEUES.STORY_PROCESSING, JOBS.PROCESS_STORY, job, {
        jobId: `story-${story.id}`,
      });
    } catch (err) {
      this.logger.error(`Could not enqueue story ${story.id}: ${String(err)}`);
      await this.prisma.story.update({
        where: { id: story.id },
        data: { processingStatus: ProcessingStatus.FAILED },
      });
      throw new ApiException(
        503,
        'SERVICE_UNAVAILABLE',
        'Processing is temporarily unavailable, retry shortly',
      );
    }
    return (await this.toViews([story], userId))[0];
  }

  async feed(userId: string): Promise<StoryGroupDto[]> {
    const rows = await this.prisma.story.findMany({
      where: {
        AND: [
          this.visibleWhere(userId),
          {
            OR: [{ authorId: userId }, { author: { followers: { some: { followerId: userId } } } }],
          },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: FEED_STORY_CAP,
      select: storySelect,
    });
    const views = await this.toViews(rows.reverse(), userId);
    const groups = new Map<string, StoryGroupDto & { latest: string }>();
    for (const view of views) {
      const group = groups.get(view.author.id) ?? {
        user: view.author,
        hasUnseen: false,
        stories: [],
        latest: view.createdAt,
      };
      group.stories.push(view);
      group.hasUnseen ||= !view.viewer.seen;
      group.latest = view.createdAt;
      groups.set(view.author.id, group);
    }
    return [...groups.values()]
      .sort(
        (a, b) =>
          Number(b.user.id === userId) - Number(a.user.id === userId) ||
          Number(b.hasUnseen) - Number(a.hasUnseen) ||
          b.latest.localeCompare(a.latest),
      )
      .slice(0, FEED_GROUP_CAP)
      .map(({ latest: _latest, ...group }) => group);
  }

  async forUser(viewerId: string, authorId: string): Promise<StoryViewDto[]> {
    const rows = await this.prisma.story.findMany({
      where: this.visibleWhere(viewerId, authorId),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
      select: storySelect,
    });
    return this.toViews(rows, viewerId);
  }

  /** Idempotent: the first view of a story by a user counts, repeats and the owner's own views do not. */
  async markViewed(viewerId: string, storyId: string): Promise<void> {
    const story = await this.visibleStory(viewerId, storyId);
    if (story.authorId === viewerId) return;
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.storyView.createMany({
        data: [{ storyId, viewerId }],
        skipDuplicates: true,
      });
      if (count > 0) {
        await tx.story.update({ where: { id: storyId }, data: { viewsCount: { increment: 1 } } });
      }
    });
  }

  async viewers(
    userId: string,
    storyId: string,
    query: { cursor?: string; limit?: number },
  ): Promise<Page<StoryViewerDto>> {
    await this.ownStory(userId, storyId);
    const q = keysetQuery<Prisma.StoryViewWhereInput, Prisma.StoryViewOrderByWithRelationInput>({
      cursor: query.cursor,
      limit: query.limit,
      timeField: 'viewedAt',
      idField: 'viewerId',
    });
    const rows = await this.prisma.storyView.findMany({
      where: {
        AND: [{ storyId, viewer: this.visibility.userVisibleWhere(userId) }, q.where],
      },
      orderBy: q.orderBy,
      take: q.take,
      select: { viewerId: true, viewedAt: true, viewer: { select: userSummarySelect } },
    });
    const page = toCursorPage(rows, q, (r) => ({ time: r.viewedAt, id: r.viewerId }));
    const summaries = await this.users.toSummary(
      page.items.map((r) => r.viewer),
      userId,
    );
    return {
      items: page.items.map((r, i) => ({ user: summaries[i], viewedAt: r.viewedAt.toISOString() })),
      nextCursor: page.nextCursor,
    };
  }

  async remove(userId: string, storyId: string): Promise<void> {
    const story = await this.ownStory(userId, storyId);
    await this.prisma.story.delete({ where: { id: storyId } });
    await this.discardMedia(story);
  }

  async report(userId: string, storyId: string, dto: ReportInputDto): Promise<{ id: string }> {
    const story = await this.visibleStory(userId, storyId);
    if (story.authorId === userId) {
      throw ApiException.validation([{ field: 'id', message: 'You cannot report your own story' }]);
    }
    return this.ports.submitReport({
      reporterId: userId,
      targetType: ReportTargetType.STORY,
      targetId: storyId,
      targetUserId: story.authorId,
      reason: dto.reason,
      details: dto.details ?? null,
    });
  }

  /** Worker callback (`POST /internal/stories/:id/processing-result`). Returns `false` for a stale result. */
  async applyProcessingResult(storyId: string, result: StoryProcessingResult): Promise<boolean> {
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
      select: { id: true, processingStatus: true },
    });
    if (!story) throw ApiException.notFound('Story not found');
    if (story.processingStatus === ProcessingStatus.READY) return false;
    if (result.status === 'FAILED') {
      await this.prisma.story.update({
        where: { id: storyId },
        data: { processingStatus: ProcessingStatus.FAILED },
      });
      return true;
    }
    if (!result.mediaKey) {
      throw ApiException.validation([
        { field: 'mediaKey', message: 'A READY result needs mediaKey' },
      ]);
    }
    await this.prisma.story.update({
      where: { id: storyId },
      data: {
        processingStatus: ProcessingStatus.READY,
        mediaKey: result.mediaKey,
        thumbnailKey: result.thumbnailKey ?? null,
        durationMs: result.durationMs ?? null,
      },
    });
    return true;
  }

  /** Deletes expired stories (rows and objects) in batches; used by the `expire-stories` task. */
  async expire(now: Date = new Date(), batch = 200): Promise<number> {
    let deleted = 0;
    for (;;) {
      const rows = await this.prisma.story.findMany({
        where: { expiresAt: { lte: now } },
        orderBy: { expiresAt: 'asc' },
        take: batch,
        select: { id: true, mediaKey: true, thumbnailKey: true },
      });
      if (rows.length === 0) return deleted;
      await this.prisma.story.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
      for (const row of rows) await this.discardMedia(row);
      deleted += rows.length;
    }
  }

  // ---------------------------------------------------------------------------------------------

  private async discardMedia(story: { mediaKey: string; thumbnailKey: string | null }) {
    for (const key of [story.mediaKey, story.thumbnailKey]) {
      await this.assets.release(key).catch((err: unknown) => {
        this.logger.warn(`Could not delete story object ${String(key)}: ${String(err)}`);
      });
    }
  }

  private async visibleStory(viewerId: string, storyId: string) {
    const story = await this.prisma.story.findFirst({
      where: { AND: [{ id: storyId }, this.visibleWhere(viewerId)] },
      select: { id: true, authorId: true },
    });
    if (!story) throw ApiException.notFound('Story not found');
    return story;
  }

  private async ownStory(userId: string, storyId: string) {
    const story = await this.prisma.story.findFirst({
      where: { id: storyId, authorId: userId },
      select: { id: true, mediaKey: true, thumbnailKey: true },
    });
    if (!story) throw ApiException.notFound('Story not found');
    return story;
  }

  private async toViews(rows: StoryRow[], viewerId: string): Promise<StoryViewDto[]> {
    if (rows.length === 0) return [];
    const [urls, authors, seen] = await Promise.all([
      this.media.urls(rows.flatMap((r) => [r.mediaKey, r.thumbnailKey])),
      this.users.toSummary(
        [...new Map(rows.map((r) => [r.author.id, r.author])).values()],
        viewerId,
      ),
      this.prisma.storyView.findMany({
        where: { viewerId, storyId: { in: rows.map((r) => r.id) } },
        select: { storyId: true },
      }),
    ]);
    const authorById = new Map<string, UserSummaryDto>(authors.map((a) => [a.id, a]));
    const seenIds = new Set(seen.map((s) => s.storyId));
    return rows.map((row) => {
      const isOwner = row.authorId === viewerId;
      const view: StoryViewDto = {
        id: row.id,
        author: authorById.get(row.authorId) as UserSummaryDto,
        mediaType: row.mediaType,
        mediaUrl: urls.get(row.mediaKey) ?? null,
        thumbnailUrl: row.thumbnailKey ? (urls.get(row.thumbnailKey) ?? null) : null,
        durationMs: row.durationMs,
        caption: row.caption,
        visibility: row.visibility,
        expiresAt: row.expiresAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        viewer: { seen: isOwner || seenIds.has(row.id) },
      };
      if (isOwner) {
        view.viewsCount = row.viewsCount;
        view.processingStatus = row.processingStatus;
      }
      return view;
    });
  }
}
