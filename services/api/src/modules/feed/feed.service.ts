import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Page } from '@nova/shared-contracts';
import type { Locale } from '../../common/http/locale';
import { clampLimit, decodeCursor, encodeCursor } from '../../common/pagination';
import { VisibilityService } from '../../common/privacy';
import { RedisService } from '../../common/redis';
import { PrismaService } from '../../database';
import type { VideoViewDto } from '../videos/dto/video-views.dto';
import { VideoListingService } from '../videos/video-listing.service';
import { VideoPresenter } from '../videos/video.presenter';
import { FEED_WEIGHTS, type FeedWeights } from './feed.config';
import { RANKING_STRATEGY, type RankingStrategy } from './ranking-strategy';

interface Snapshot {
  /** Viewer the snapshot was ranked for (`null` = anonymous). */
  v: string | null;
  ids: string[];
}

interface ForYouCursor {
  /** Snapshot id */
  s: string;
  /** Offset of the next item inside the snapshot */
  o: number;
}

const snapshotKey = (id: string): string => `feed:snapshot:${id}`;

@Injectable()
export class FeedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    private readonly redis: RedisService,
    private readonly listing: VideoListingService,
    private readonly presenter: VideoPresenter,
    @Inject(RANKING_STRATEGY) private readonly strategy: RankingStrategy,
    @Inject(FEED_WEIGHTS) private readonly weights: FeedWeights,
  ) {}

  /**
   * "For You". The first page ranks once and stores the ordered ids as a snapshot (Redis, 15 min); the
   * cursor is `(snapshotId, offset)`, so pages never repeat or reorder videos while the snapshot lives, even
   * though scores keep changing. Items that became invisible since (deleted, blocked, …) are skipped.
   * An expired snapshot is re-ranked and continues at the same offset (best effort, a repeat is possible).
   */
  async forYou(
    viewerId: string | null,
    options: { cursor?: string | null; limit?: number; locale?: Locale },
  ): Promise<Page<VideoViewDto>> {
    const limit = clampLimit(options.limit);
    const cursor = options.cursor ? this.decode(options.cursor) : null;
    const snapshotId = cursor?.s ?? this.newSnapshotId(viewerId);
    const snapshot = await this.snapshot(snapshotId, viewerId);
    let position = cursor?.o ?? 0;

    const items: VideoViewDto[] = [];
    while (items.length < limit && position < snapshot.ids.length) {
      const chunk = snapshot.ids.slice(position, position + (limit - items.length));
      position += chunk.length;
      const visible = await this.stillVisible(chunk, viewerId);
      items.push(
        ...(await this.presenter.viewsByIds(visible, viewerId, { locale: options.locale })),
      );
    }
    return {
      items,
      nextCursor:
        position < snapshot.ids.length
          ? encodeCursor({ s: snapshotId, o: position } satisfies ForYouCursor)
          : null,
    };
  }

  /** Newest videos of followed creators. */
  following(
    viewerId: string,
    options: { cursor?: string | null; limit?: number; locale?: Locale },
  ) {
    return this.listing.latest(
      viewerId,
      { author: { followers: { some: { followerId: viewerId } } } },
      options,
    );
  }

  /** Newest videos, optionally of one category. */
  latest(
    viewerId: string | null,
    options: { cursor?: string | null; limit?: number; locale?: Locale; categoryId?: string },
  ) {
    return this.listing.latest(
      viewerId,
      options.categoryId ? { categoryId: options.categoryId } : {},
      options,
    );
  }

  private newSnapshotId(viewerId: string | null): string {
    // anonymous callers share one snapshot per minute (no personalisation, so it is cheap to reuse)
    return viewerId ? randomUUID() : `anon-${Math.floor(Date.now() / 60_000)}`;
  }

  private async snapshot(id: string, viewerId: string | null): Promise<Snapshot> {
    const raw = await this.redis.client.get(snapshotKey(id));
    if (raw) {
      const stored = JSON.parse(raw) as Snapshot;
      if (stored.v !== viewerId) {
        throw this.invalidCursor();
      }
      return stored;
    }
    const ranked = await this.strategy.rank({
      viewerId,
      now: new Date(),
      size: this.weights.snapshotSize,
    });
    const snapshot: Snapshot = { v: viewerId, ids: ranked.map((item) => item.id) };
    await this.redis.client.set(
      snapshotKey(id),
      JSON.stringify(snapshot),
      'EX',
      this.weights.snapshotTtlSeconds,
    );
    return snapshot;
  }

  private async stillVisible(ids: string[], viewerId: string | null): Promise<string[]> {
    const rows = await this.prisma.video.findMany({
      where: { AND: [{ id: { in: ids } }, this.visibility.videoVisibleWhere(viewerId)] },
      select: { id: true },
    });
    const visible = new Set(rows.map((row) => row.id));
    return ids.filter((id) => visible.has(id));
  }

  private decode(raw: string): ForYouCursor {
    return decodeCursor(raw, (value) => {
      if (typeof value !== 'object' || value === null) return null;
      const { s, o } = value as Partial<ForYouCursor>;
      return typeof s === 'string' &&
        s.length > 0 &&
        s.length <= 64 &&
        /^[A-Za-z0-9-]+$/.test(s) &&
        Number.isInteger(o) &&
        (o as number) >= 0
        ? { s, o: o as number }
        : null;
    });
  }

  private invalidCursor(): Error {
    try {
      decodeCursor('!', () => null);
    } catch (err) {
      return err as Error;
    }
    return new Error('invalid cursor');
  }
}
