import { Injectable } from '@nestjs/common';
import type { Page } from '@nova/shared-contracts';
import type { Locale } from '../../common/http/locale';
import { MediaUrlService } from '../../common/media';
import { CacheService } from '../../common/redis';
import { ApiException } from '../../common/errors';
import { PrismaService } from '../../database';
import type { CategoryViewDto } from '../videos/dto/video-views.dto';
import type { VideoViewDto } from '../videos/dto/video-views.dto';
import { VideoListingService, type ListOptions } from '../videos/video-listing.service';
import { toCategoryView } from '../videos/video.presenter';

/** Cache key of the active category rows; admin category mutations delete it. */
export const CATEGORIES_CACHE_KEY = 'categories:active';
const CATEGORIES_CACHE_SECONDS = 300;

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaUrlService,
    private readonly listing: VideoListingService,
    private readonly cache: CacheService,
  ) {}

  /** Active categories in display order, localised. */
  async list(locale: Locale): Promise<CategoryViewDto[]> {
    const rows = await this.cache.remember(CATEGORIES_CACHE_KEY, CATEGORIES_CACHE_SECONDS, () =>
      this.prisma.category.findMany({
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
    );
    const icons = await this.media.urls(rows.map((row) => row.iconKey));
    return rows.map((row) =>
      toCategoryView(row, row.iconKey ? (icons.get(row.iconKey) ?? null) : null, locale),
    );
  }

  async videos(
    viewerId: string | null,
    slug: string,
    options: ListOptions,
  ): Promise<Page<VideoViewDto>> {
    const category = await this.prisma.category.findFirst({
      where: { slug: slug.toLowerCase(), isActive: true },
      select: { id: true },
    });
    if (!category) throw ApiException.notFound('Category not found');
    return this.listing.latest(viewerId, { categoryId: category.id }, options);
  }
}
