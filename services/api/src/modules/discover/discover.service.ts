import { Injectable } from '@nestjs/common';
import type { Page } from '@nova/shared-contracts';
import type { Locale } from '../../common/http/locale';
import { clampLimit, decodeCursor, encodeCursor } from '../../common/pagination';
import { UserPresenter, type UserSummaryDto } from '../../common/presenters';
import { activeUnblockedUserWhere } from '../../common/privacy';
import { PrismaService } from '../../database';
import { CategoriesService } from '../categories/categories.service';
import { HashtagsService } from '../categories/hashtags.service';
import type { VideoViewDto } from '../videos/dto/video-views.dto';
import { VideoListingService } from '../videos/video-listing.service';
import type { DiscoverOverviewDto } from './dto/discover.dto';

const OVERVIEW_SIZE = 10;

const parseCursor = <T>(
  raw: string | null | undefined,
  guard: (v: Record<string, unknown>) => T | null,
): T | null =>
  raw
    ? decodeCursor(raw, (value) =>
        typeof value === 'object' && value !== null
          ? guard(value as Record<string, unknown>)
          : null,
      )
    : null;

@Injectable()
export class DiscoverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UserPresenter,
    private readonly listing: VideoListingService,
    private readonly categories: CategoriesService,
    private readonly hashtags: HashtagsService,
  ) {}

  async overview(viewerId: string | null, locale: Locale): Promise<DiscoverOverviewDto> {
    const [categories, trendingHashtags, trendingVideos, creators] = await Promise.all([
      this.categories.list(locale),
      this.hashtags.trending(OVERVIEW_SIZE),
      this.trendingVideos(viewerId, { limit: OVERVIEW_SIZE, locale }),
      this.popularCreators(viewerId, { limit: OVERVIEW_SIZE }),
    ]);
    return {
      categories,
      trendingHashtags,
      trendingVideos: trendingVideos.items,
      popularCreators: creators.items,
    };
  }

  trendingVideos(
    viewerId: string | null,
    options: { cursor?: string | null; limit?: number; locale?: Locale },
  ): Promise<Page<VideoViewDto>> {
    return this.listing.trending(viewerId, {}, options);
  }

  /** Creators with published videos ordered by followers; never the viewer, blocked or private accounts. */
  async popularCreators(
    viewerId: string | null,
    options: { cursor?: string | null; limit?: number },
  ): Promise<Page<UserSummaryDto>> {
    const limit = clampLimit(options.limit);
    const position = parseCursor(options.cursor, ({ f, i }) =>
      typeof f === 'number' && Number.isInteger(f) && typeof i === 'string' && i.length <= 64
        ? { f, i }
        : null,
    );
    const rows = await this.prisma.user.findMany({
      where: {
        AND: [
          activeUnblockedUserWhere(viewerId),
          { isPrivate: false, profile: { is: { videosCount: { gt: 0 } } } },
          viewerId ? { id: { not: viewerId } } : {},
          position
            ? {
                OR: [
                  { profile: { is: { followersCount: { lt: position.f } } } },
                  { profile: { is: { followersCount: position.f } }, id: { lt: position.i } },
                ],
              }
            : {},
        ],
      },
      orderBy: [{ profile: { followersCount: 'desc' } }, { id: 'desc' }],
      take: limit + 1,
      select: { id: true, profile: { select: { followersCount: true } } },
    });
    const pageRows = rows.slice(0, limit);
    const last = pageRows[pageRows.length - 1];
    return {
      items: await this.users.summariesByIds(
        pageRows.map((row) => row.id),
        viewerId,
      ),
      nextCursor:
        rows.length > limit && last
          ? encodeCursor({ f: last.profile?.followersCount ?? 0, i: last.id })
          : null,
    };
  }

  /**
   * Accounts the viewer may want to follow: ranked by the number of followed users who follow them (×3)
   * plus a small popularity prior. Excludes self, already followed, pending requests, blocks (either
   * direction), private and non-active accounts. Offset cursor: the ranking is cheap to recompute and
   * suggestions tolerate small reshuffles.
   */
  async suggestedUsers(
    viewerId: string,
    options: { cursor?: string | null; limit?: number },
  ): Promise<Page<UserSummaryDto>> {
    const limit = clampLimit(options.limit);
    const position = parseCursor(options.cursor, ({ o }) =>
      typeof o === 'number' && Number.isInteger(o) && o >= 0 && o <= 1000 ? { o } : null,
    );
    const offset = position?.o ?? 0;
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT u.id
      FROM users u
      JOIN profiles p ON p."userId" = u.id
      LEFT JOIN (
        SELECT f2."followingId" AS id, count(*) AS mutuals
        FROM follows f1
        JOIN follows f2 ON f2."followerId" = f1."followingId"
        WHERE f1."followerId" = ${viewerId}::uuid
        GROUP BY f2."followingId"
      ) m ON m.id = u.id
      WHERE u.status = 'ACTIVE' AND u."isPrivate" = false AND u.id <> ${viewerId}::uuid
        AND NOT EXISTS (SELECT 1 FROM follows f WHERE f."followerId" = ${viewerId}::uuid AND f."followingId" = u.id)
        AND NOT EXISTS (SELECT 1 FROM follow_requests r WHERE r."requesterId" = ${viewerId}::uuid
                        AND r."targetId" = u.id AND r.status = 'PENDING')
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b."blockerId" = ${viewerId}::uuid AND b."blockedId" = u.id)
                        OR (b."blockerId" = u.id AND b."blockedId" = ${viewerId}::uuid))
      ORDER BY (COALESCE(m.mutuals, 0) * 3 + LN(1 + p."followersCount") * 0.5) DESC, u.id DESC
      LIMIT ${limit + 1} OFFSET ${offset}`;
    const pageRows = rows.slice(0, limit);
    return {
      items: await this.users.summariesByIds(
        pageRows.map((row) => row.id),
        viewerId,
      ),
      nextCursor:
        rows.length > limit && offset + limit <= 1000 ? encodeCursor({ o: offset + limit }) : null,
    };
  }
}
