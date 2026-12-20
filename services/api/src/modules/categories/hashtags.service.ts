import { Injectable } from '@nestjs/common';
import type { Page } from '@nova/shared-contracts';
import { ApiException } from '../../common/errors';
import { CacheService } from '../../common/redis';
import { PrismaService } from '../../database';
import type { HashtagViewDto, VideoViewDto } from '../videos/dto/video-views.dto';
import { normalizeHashtag } from '../videos/hashtags';
import { VideoListingService, type ListOptions } from '../videos/video-listing.service';

export const TRENDING_HASHTAGS_WINDOW_DAYS = 7;
const TRENDING_CACHE_SECONDS = 60;

@Injectable()
export class HashtagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly listing: VideoListingService,
  ) {}

  /** Tags most used by videos published in the last 7 days (public videos only); cached for a minute. */
  trending(limit = 20): Promise<HashtagViewDto[]> {
    const take = Math.min(Math.max(Math.trunc(limit) || 20, 1), 50);
    return this.cache.remember(`hashtags:trending:${take}`, TRENDING_CACHE_SECONDS, async () => {
      const rows = await this.prisma.$queryRaw<Array<{ tag: string; videosCount: number }>>`
        SELECT h.tag, h."videosCount"
        FROM hashtags h
        JOIN (
          SELECT vh."hashtagId" AS id, count(*) AS uses
          FROM video_hashtags vh
          JOIN videos v ON v.id = vh."videoId"
          WHERE v."deletedAt" IS NULL AND v."publishedAt" IS NOT NULL
            AND v."publishedAt" > now() - make_interval(days => ${TRENDING_HASHTAGS_WINDOW_DAYS})
            AND v.visibility = 'PUBLIC' AND v."moderationStatus" = 'ACTIVE'
          GROUP BY vh."hashtagId"
        ) recent ON recent.id = h.id
        WHERE h."isBlocked" = false
        ORDER BY recent.uses DESC, h."videosCount" DESC, h.tag ASC
        LIMIT ${take}`;
      return rows.map((row) => ({ tag: row.tag, videosCount: Number(row.videosCount) }));
    });
  }

  async get(rawTag: string): Promise<HashtagViewDto> {
    const hashtag = await this.find(rawTag);
    return { tag: hashtag.tag, videosCount: hashtag.videosCount };
  }

  async videos(
    viewerId: string | null,
    rawTag: string,
    options: ListOptions,
  ): Promise<Page<VideoViewDto>> {
    const hashtag = await this.find(rawTag);
    return this.listing.latest(
      viewerId,
      { hashtags: { some: { hashtagId: hashtag.id } } },
      options,
    );
  }

  private async find(rawTag: string) {
    const tag = normalizeHashtag(rawTag);
    const hashtag = tag
      ? await this.prisma.hashtag.findFirst({ where: { tag, isBlocked: false } })
      : null;
    if (!hashtag) throw ApiException.notFound('Hashtag not found');
    return hashtag;
  }
}
