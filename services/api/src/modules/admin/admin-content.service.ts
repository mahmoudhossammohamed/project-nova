import { Injectable, Logger } from '@nestjs/common';
import { CacheService } from '../../common/redis';
import { CATEGORIES_CACHE_KEY } from '../categories/categories.service';
import { JOBS, QUEUES, APP_SETTING_KEYS, type ProcessVideoJobData } from '@nova/shared-contracts';
import { Prisma, ProcessingStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { AuditService } from '../../common/audit';
import { ApiException } from '../../common/errors';
import { MediaUrlService } from '../../common/media/media-url.service';
import { adminPageArgs, resolveSort, toAdminPage } from '../../common/pagination';
import { UserMiniPresenter } from '../../common/presenters';
import { QueuesService } from '../../common/queues';
import { AppSettingsService } from '../../common/settings';
import { EnforcementService, type Actor, type ClientInfo } from '../moderation/enforcement.service';
import type {
  AdminCommentListQueryDto,
  AdminHashtagListQueryDto,
  AdminVideoListQueryDto,
  CreateCategoryDto,
  RemoveCommentDto,
  RemoveContentDto,
  UpdateCategoryDto,
} from './dto/admin-content.dto';
import type { AdminPageQueryDto } from '../../common/pagination';

const VIDEO_SORTS: Record<string, string> = {
  createdAt: 'createdAt',
  views: 'viewsCount',
  likes: 'likesCount',
  comments: 'commentsCount',
};

const videoInclude = {
  category: { select: { id: true, slug: true, name: true } },
  hashtags: { select: { hashtag: { select: { tag: true } } } },
} satisfies Prisma.VideoInclude;
type VideoRow = Prisma.VideoGetPayload<{ include: typeof videoInclude }>;

interface RenditionJson {
  name?: string;
  width?: number;
  height?: number;
  bitrateKbps?: number;
  sizeBytes?: number;
}

/** Staff views and actions for videos, comments, categories and hashtags. */
@Injectable()
export class AdminContentService {
  private readonly logger = new Logger(AdminContentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly media: MediaUrlService,
    private readonly users: UserMiniPresenter,
    private readonly enforcement: EnforcementService,
    private readonly queues: QueuesService,
    private readonly settings: AppSettingsService,
    private readonly cache: CacheService,
  ) {}

  // ───────────────────────────── videos ─────────────────────────────

  /** Signed URLs regardless of visibility: staff must be able to review private/removed media. */
  private async signed(video: VideoRow, key: string | null): Promise<string | null> {
    if (!key) return null;
    try {
      return await this.media.prefixReadUrl(`videos/${video.id}/`, key);
    } catch (err) {
      this.logger.warn(`Cannot sign ${key}: ${String(err)}`);
      return this.media.url(key);
    }
  }

  private async toVideoViews(rows: VideoRow[], withPlayback: boolean) {
    const minis = await this.users.byIds(rows.map((v) => v.authorId));
    const thumbs = await this.media.urls(rows.map((v) => v.coverKey ?? v.thumbnailKey));
    return Promise.all(
      rows.map(async (v) => {
        const thumbKey = v.coverKey ?? v.thumbnailKey;
        const ready = v.processingStatus === ProcessingStatus.READY;
        return {
          id: v.id,
          author: minis.get(v.authorId)!,
          caption: v.caption,
          description: v.description,
          hashtags: v.hashtags.map((h) => h.hashtag.tag),
          category: v.category,
          visibility: v.visibility,
          allowComments: v.allowComments,
          sound:
            v.soundTitle || v.soundArtist
              ? { title: v.soundTitle, artist: v.soundArtist, isOriginal: false }
              : { title: null, artist: null, isOriginal: true },
          playback: {
            hlsUrl: withPlayback && ready ? await this.signed(v, v.hlsMasterKey) : null,
            mp4Url: withPlayback && ready ? await this.signed(v, v.mp4Key) : null,
            thumbnailUrl: thumbKey ? (thumbs.get(thumbKey) ?? null) : null,
            durationMs: v.durationMs,
            width: v.width,
            height: v.height,
            aspectRatio: v.width && v.height ? Number((v.width / v.height).toFixed(4)) : null,
          },
          stats: {
            views: v.viewsCount,
            likes: v.likesCount,
            comments: v.commentsCount,
            shares: v.sharesCount,
            saves: v.savesCount,
          },
          isPublished: v.publishedAt !== null,
          publishedAt: v.publishedAt?.toISOString() ?? null,
          createdAt: v.createdAt.toISOString(),
          updatedAt: v.updatedAt.toISOString(),
          deletedAt: v.deletedAt?.toISOString() ?? null,
          processingStatus: v.processingStatus,
          processingError: v.processingError,
          moderationStatus: v.moderationStatus,
          moderationReason: v.moderationReason,
          sizeBytes: v.sizeBytes === null ? null : Number(v.sizeBytes),
          mimeType: v.mimeType,
          publishRequested: v.publishRequested,
          renditions: ((v.renditions as RenditionJson[] | null) ?? []).map((r) => ({
            name: String(r.name ?? ''),
            width: r.width ?? null,
            height: r.height ?? null,
            bitrateKbps: r.bitrateKbps ?? null,
            sizeBytes: r.sizeBytes ?? null,
          })),
        };
      }),
    );
  }

  async listVideos(query: AdminVideoListQueryDto) {
    const q = query.q?.trim();
    const where: Prisma.VideoWhereInput = {
      ...(query.moderationStatus ? { moderationStatus: query.moderationStatus } : {}),
      ...(query.processingStatus ? { processingStatus: query.processingStatus } : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.authorId ? { authorId: query.authorId } : {}),
      ...(q
        ? {
            OR: [
              { caption: { contains: q, mode: 'insensitive' } },
              {
                hashtags: {
                  some: { hashtag: { tag: { contains: q.replace(/^#/, '').toLowerCase() } } },
                },
              },
            ],
          }
        : {}),
    };
    const { skip, take, page, pageSize } = adminPageArgs(query);
    const [rows, total] = await Promise.all([
      this.prisma.video.findMany({
        where,
        skip,
        take,
        include: videoInclude,
        orderBy: resolveSort(
          VIDEO_SORTS[query.sort ?? ''] ?? undefined,
          query.order,
          Object.values(VIDEO_SORTS),
          'createdAt',
        ),
      }),
      this.prisma.video.count({ where }),
    ]);
    return toAdminPage(await this.toVideoViews(rows, false), total, page, pageSize);
  }

  async videoDetail(id: string) {
    const video = await this.prisma.video.findUnique({ where: { id }, include: videoInclude });
    if (!video) throw ApiException.notFound('Video not found');
    return (await this.toVideoViews([video], true))[0];
  }

  async removeVideo(actor: Actor, id: string, dto: RemoveContentDto, client: ClientInfo) {
    await this.enforcement.run(async (tx) => {
      const applied = await this.enforcement.applyRemoveContent(tx, actor, 'VIDEO', id, dto, {
        client,
      });
      return { result: undefined, after: applied.after };
    });
    return this.videoDetail(id);
  }

  async restoreVideo(actor: Actor, id: string, client: ClientInfo) {
    await this.enforcement.run(async (tx) => {
      const applied = await this.enforcement.applyRestoreContent(
        tx,
        actor,
        'VIDEO',
        id,
        {},
        { client },
      );
      return { result: undefined, after: applied.after };
    });
    return this.videoDetail(id);
  }

  /** Re-enqueues processing from the stored source object (e.g. after a worker failure). */
  async reprocessVideo(actor: Actor, id: string, client: ClientInfo) {
    const video = await this.prisma.video.findUnique({ where: { id } });
    if (!video) throw ApiException.notFound('Video not found');
    if (video.deletedAt) throw ApiException.conflict('The video was deleted');
    if (!video.sourceKey)
      throw ApiException.conflict('The video has no uploaded source to reprocess');
    if (video.processingStatus === ProcessingStatus.PROCESSING) {
      throw ApiException.conflict('The video is being processed right now');
    }
    const moved = await this.prisma.$transaction(async (tx) => {
      const result = await tx.video.updateMany({
        where: { id, processingStatus: { not: ProcessingStatus.PROCESSING } },
        data: { processingStatus: ProcessingStatus.UPLOADED, processingError: null },
      });
      if (result.count === 0) return false;
      await this.audit.logWithin(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.video.reprocess',
        entityType: 'video',
        entityId: id,
        metadata: { previousStatus: video.processingStatus },
        ip: client.ip,
        userAgent: client.userAgent,
      });
      return true;
    });
    if (!moved) throw ApiException.conflict('The video is being processed right now');
    const job: ProcessVideoJobData = {
      videoId: id,
      sourceKey: video.sourceKey,
      trimStartMs: video.trimStartMs,
      trimEndMs: video.trimEndMs,
      coverTimeMs: video.coverTimeMs,
      customCoverKey: video.coverKey,
      maxDurationSeconds: await this.settings.getNumber(APP_SETTING_KEYS.MAX_VIDEO_SECONDS),
    };
    try {
      await this.queues.add(QUEUES.VIDEO_PROCESSING, JOBS.PROCESS_VIDEO, job, {
        jobId: `video-${id}-reprocess-${Date.now()}`,
      });
    } catch (err) {
      await this.prisma.video.updateMany({
        where: { id, processingStatus: ProcessingStatus.UPLOADED },
        data: { processingStatus: video.processingStatus, processingError: video.processingError },
      });
      this.logger.error(`Could not enqueue reprocess of ${id}: ${String(err)}`);
      throw new ApiException(503, 'SERVICE_UNAVAILABLE', 'Processing is temporarily unavailable');
    }
    await this.prisma.video.updateMany({
      where: { id, processingStatus: ProcessingStatus.UPLOADED },
      data: { processingStatus: ProcessingStatus.QUEUED, processingQueuedAt: new Date() },
    });
    return this.videoDetail(id);
  }

  // ───────────────────────────── comments ─────────────────────────────

  async listComments(query: AdminCommentListQueryDto) {
    const q = query.q?.trim();
    const where: Prisma.CommentWhereInput = {
      ...(query.moderationStatus ? { moderationStatus: query.moderationStatus } : {}),
      ...(q ? { body: { contains: q, mode: 'insensitive' } } : {}),
    };
    const { skip, take, page, pageSize } = adminPageArgs(query);
    const [rows, total] = await Promise.all([
      this.prisma.comment.findMany({
        where,
        skip,
        take,
        include: { video: { select: { caption: true } } },
        orderBy: resolveSort(
          query.sort,
          query.order,
          ['createdAt', 'likesCount'] as const,
          'createdAt',
        ),
      }),
      this.prisma.comment.count({ where }),
    ]);
    return toAdminPage(await this.toCommentViews(rows), total, page, pageSize);
  }

  private async toCommentViews(
    rows: Array<Prisma.CommentGetPayload<{ include: { video: { select: { caption: true } } } }>>,
  ) {
    const minis = await this.users.byIds(rows.map((c) => c.authorId));
    return rows.map((c) => ({
      id: c.id,
      videoId: c.videoId,
      videoCaption: c.video.caption || null,
      author: minis.get(c.authorId)!,
      parentId: c.parentId,
      body: c.body,
      likesCount: c.likesCount,
      repliesCount: c.repliesCount,
      moderationStatus: c.moderationStatus,
      deletedAt: c.deletedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
    }));
  }

  private async commentView(id: string) {
    const row = await this.prisma.comment.findUniqueOrThrow({
      where: { id },
      include: { video: { select: { caption: true } } },
    });
    return (await this.toCommentViews([row]))[0];
  }

  async removeComment(actor: Actor, id: string, dto: RemoveCommentDto, client: ClientInfo) {
    await this.enforcement.run(async (tx) => {
      const applied = await this.enforcement.applyRemoveContent(
        tx,
        actor,
        'COMMENT',
        id,
        { reason: dto.reason ?? 'Removed by moderation' },
        { client },
      );
      return { result: undefined, after: applied.after };
    });
    return this.commentView(id);
  }

  async restoreComment(actor: Actor, id: string, client: ClientInfo) {
    await this.enforcement.run(async (tx) => {
      const applied = await this.enforcement.applyRestoreContent(
        tx,
        actor,
        'COMMENT',
        id,
        {},
        { client },
      );
      return { result: undefined, after: applied.after };
    });
    return this.commentView(id);
  }

  // ───────────────────────────── categories ─────────────────────────────

  private categoryView(c: Prisma.CategoryGetPayload<object> & { _count: { videos: number } }) {
    return {
      id: c.id,
      slug: c.slug,
      name: c.name,
      description: c.description,
      iconKey: c.iconKey,
      sortOrder: c.sortOrder,
      isActive: c.isActive,
      translations: (c.translations ?? {}) as Record<string, unknown>,
      videosCount: c._count.videos,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    };
  }

  async listCategories(query: AdminPageQueryDto) {
    const q = query.q?.trim();
    const where: Prisma.CategoryWhereInput = q
      ? {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { slug: { contains: q.toLowerCase() } },
          ],
        }
      : {};
    const { skip, take, page, pageSize } = adminPageArgs({
      ...query,
      pageSize: query.pageSize ?? 50,
    });
    const sort = query.sort ?? 'sortOrder';
    const dir = query.sort ? query.order : 'asc';
    const orderBy: Prisma.CategoryOrderByWithRelationInput[] =
      sort === 'videosCount'
        ? [{ videos: { _count: dir } }, { id: dir }]
        : (resolveSort(
            sort,
            dir,
            ['sortOrder', 'name', 'updatedAt'] as const,
            'sortOrder',
          ) as Prisma.CategoryOrderByWithRelationInput[]);
    const [rows, total] = await Promise.all([
      this.prisma.category.findMany({
        where,
        skip,
        take,
        orderBy,
        include: { _count: { select: { videos: true } } },
      }),
      this.prisma.category.count({ where }),
    ]);
    return toAdminPage(
      rows.map((c) => this.categoryView(c)),
      total,
      page,
      pageSize,
    );
  }

  private normalizeTranslations(
    input: CreateCategoryDto['translations'],
  ): Prisma.InputJsonValue | undefined {
    if (!input) return undefined;
    const out: Record<string, { name: string; description: string }> = {};
    for (const [locale, value] of Object.entries(input)) {
      if (!/^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(locale)) {
        throw ApiException.validation([
          { field: 'translations', message: `Invalid locale "${locale}"` },
        ]);
      }
      const name = typeof value?.name === 'string' ? value.name.trim() : '';
      const description = typeof value?.description === 'string' ? value.description.trim() : '';
      if (name.length > 80 || description.length > 500) {
        throw ApiException.validation([
          { field: 'translations', message: `Translation "${locale}" is too long` },
        ]);
      }
      out[locale] = { name, description };
    }
    return out;
  }

  async createCategory(actor: Actor, dto: CreateCategoryDto, client: ClientInfo) {
    const translations = this.normalizeTranslations(dto.translations);
    const created = await this.prisma.$transaction(async (tx) => {
      if (await tx.category.findUnique({ where: { slug: dto.slug }, select: { id: true } })) {
        throw ApiException.conflict('A category with this slug already exists');
      }
      const row = await tx.category.create({
        data: {
          slug: dto.slug,
          name: dto.name,
          description: dto.description ?? null,
          iconKey: dto.iconKey ?? null,
          sortOrder: dto.sortOrder ?? 0,
          isActive: dto.isActive ?? true,
          ...(translations ? { translations } : {}),
        },
        include: { _count: { select: { videos: true } } },
      });
      await this.audit.logWithin(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.category.create',
        entityType: 'category',
        entityId: row.id,
        metadata: { slug: row.slug },
        ip: client.ip,
        userAgent: client.userAgent,
      });
      return row;
    });
    await this.cache.del(CATEGORIES_CACHE_KEY);
    return this.categoryView(created);
  }

  async updateCategory(actor: Actor, id: string, dto: UpdateCategoryDto, client: ClientInfo) {
    const translations = this.normalizeTranslations(dto.translations);
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.category.findUnique({ where: { id }, select: { id: true } });
      if (!existing) throw ApiException.notFound('Category not found');
      if (dto.slug) {
        const clash = await tx.category.findFirst({
          where: { slug: dto.slug, id: { not: id } },
          select: { id: true },
        });
        if (clash) throw ApiException.conflict('A category with this slug already exists');
      }
      const row = await tx.category.update({
        where: { id },
        data: {
          ...(dto.slug !== undefined ? { slug: dto.slug } : {}),
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.iconKey !== undefined ? { iconKey: dto.iconKey } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(translations ? { translations } : {}),
        },
        include: { _count: { select: { videos: true } } },
      });
      await this.audit.logWithin(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.category.update',
        entityType: 'category',
        entityId: id,
        metadata: { fields: Object.keys(dto) },
        ip: client.ip,
        userAgent: client.userAgent,
      });
      return row;
    });
    await this.cache.del(CATEGORIES_CACHE_KEY);
    return this.categoryView(updated);
  }

  /** Categories referenced by videos are deactivated instead of deleted so no video loses its category. */
  async deleteCategory(actor: Actor, id: string, client: ClientInfo) {
    const result = await this.prisma.$transaction(async (tx) => {
      const category = await tx.category.findUnique({
        where: { id },
        include: { _count: { select: { videos: true } } },
      });
      if (!category) throw ApiException.notFound('Category not found');
      const used = category._count.videos > 0;
      if (used) await tx.category.update({ where: { id }, data: { isActive: false } });
      else await tx.category.delete({ where: { id } });
      await this.audit.logWithin(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: used ? 'admin.category.deactivate' : 'admin.category.delete',
        entityType: 'category',
        entityId: id,
        metadata: { slug: category.slug, videos: category._count.videos },
        ip: client.ip,
        userAgent: client.userAgent,
      });
      return { deleted: !used, deactivated: used };
    });
    await this.cache.del(CATEGORIES_CACHE_KEY);
    return result;
  }

  // ───────────────────────────── hashtags ─────────────────────────────

  async listHashtags(query: AdminHashtagListQueryDto) {
    const q = query.q?.trim().replace(/^#/, '').toLowerCase();
    const where: Prisma.HashtagWhereInput = {
      ...(query.isBlocked !== undefined ? { isBlocked: query.isBlocked } : {}),
      ...(q ? { tag: { contains: q } } : {}),
    };
    const { skip, take, page, pageSize } = adminPageArgs(query);
    const [rows, total] = await Promise.all([
      this.prisma.hashtag.findMany({
        where,
        skip,
        take,
        orderBy: resolveSort(
          query.sort,
          query.order,
          ['videosCount', 'createdAt', 'tag'] as const,
          'videosCount',
        ),
      }),
      this.prisma.hashtag.count({ where }),
    ]);
    return toAdminPage(
      rows.map((h) => this.hashtagView(h)),
      total,
      page,
      pageSize,
    );
  }

  private hashtagView(h: Prisma.HashtagGetPayload<object>) {
    return {
      id: h.id,
      tag: h.tag,
      videosCount: h.videosCount,
      isBlocked: h.isBlocked,
      createdAt: h.createdAt.toISOString(),
    };
  }

  async setHashtagBlocked(actor: Actor, id: string, isBlocked: boolean, client: ClientInfo) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.hashtag.findUnique({ where: { id } });
      if (!existing) throw ApiException.notFound('Hashtag not found');
      const row = await tx.hashtag.update({ where: { id }, data: { isBlocked } });
      await this.audit.logWithin(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: isBlocked ? 'admin.hashtag.block' : 'admin.hashtag.unblock',
        entityType: 'hashtag',
        entityId: id,
        metadata: { tag: row.tag },
        ip: client.ip,
        userAgent: client.userAgent,
      });
      return this.hashtagView(row);
    });
  }
}
