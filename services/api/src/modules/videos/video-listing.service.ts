import { Injectable } from '@nestjs/common';
import type { Page } from '@nova/shared-contracts';
import type { Locale } from '../../common/http/locale';
import {
  decodeCursor,
  encodeCursor,
  keysetQuery,
  toCursorPage,
  clampLimit,
} from '../../common/pagination';
import { VisibilityService } from '../../common/privacy';
import { PrismaService } from '../../database';
import type { Prisma } from '../../generated/prisma/client';
import type { VideoViewDto } from './dto/video-views.dto';
import { VideoPresenter, videoViewInclude } from './video.presenter';

export interface ListOptions {
  cursor?: string | null;
  limit?: number;
  locale?: Locale;
}

/**
 * Paginated lists of **published videos the viewer may see**: the visibility rule is always applied, so
 * feature modules only add their own `where` (category, hashtag, author, …).
 *
 *  - `latest`   – newest first, keyset on `(publishedAt, id)`,
 *  - `trending` – highest `trendingScore` first, keyset on `(trendingScore, id)`.
 */
@Injectable()
export class VideoListingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    private readonly presenter: VideoPresenter,
  ) {}

  async latest(
    viewerId: string | null,
    where: Prisma.VideoWhereInput,
    options: ListOptions = {},
  ): Promise<Page<VideoViewDto>> {
    const query = keysetQuery<Prisma.VideoWhereInput, Prisma.VideoOrderByWithRelationInput>({
      cursor: options.cursor,
      limit: options.limit,
      timeField: 'publishedAt',
    });
    const rows = await this.prisma.video.findMany({
      where: { AND: [this.visibility.videoVisibleWhere(viewerId), where, query.where] },
      orderBy: query.orderBy,
      take: query.take,
      include: videoViewInclude,
    });
    const page = toCursorPage(rows, query, (row) => ({
      time: row.publishedAt as Date,
      id: row.id,
    }));
    const items = await this.presenter.toViews(rows.slice(0, page.items.length), viewerId, {
      locale: options.locale,
    });
    return { items, nextCursor: page.nextCursor };
  }

  async trending(
    viewerId: string | null,
    where: Prisma.VideoWhereInput,
    options: ListOptions = {},
  ): Promise<Page<VideoViewDto>> {
    const limit = clampLimit(options.limit);
    const position = options.cursor
      ? decodeCursor(options.cursor, (value) => {
          if (typeof value !== 'object' || value === null) return null;
          const { s, i } = value as { s?: unknown; i?: unknown };
          return typeof s === 'number' &&
            Number.isFinite(s) &&
            typeof i === 'string' &&
            i.length <= 64
            ? { s, i }
            : null;
        })
      : null;
    const after: Prisma.VideoWhereInput = position
      ? {
          OR: [
            { trendingScore: { lt: position.s } },
            { trendingScore: position.s, id: { lt: position.i } },
          ],
        }
      : {};
    const rows = await this.prisma.video.findMany({
      where: {
        AND: [
          this.visibility.videoVisibleWhere(viewerId),
          { trendingScore: { gt: 0 } },
          where,
          after,
        ],
      },
      orderBy: [{ trendingScore: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: videoViewInclude,
    });
    const pageRows = rows.slice(0, limit);
    const last = pageRows[pageRows.length - 1];
    return {
      items: await this.presenter.toViews(pageRows, viewerId, { locale: options.locale }),
      nextCursor:
        rows.length > limit && last ? encodeCursor({ s: last.trendingScore, i: last.id }) : null,
    };
  }
}
