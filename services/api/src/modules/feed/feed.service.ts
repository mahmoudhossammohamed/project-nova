import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Page } from '@nova/shared-contracts';
import type { Locale } from '../../common/http/locale';
import { clampLimit, decodeCursor, encodeCursor } from '../../common/pagination';
import { VisibilityService } from '../../common/privacy';
import { RedisService } from '../../common/redis';
import {
  CircuitBreaker,
  CircuitOpenError,
  TimeoutError,
  withTimeout,
} from '../../common/resilience';
import { TelemetryService } from '../../common/telemetry';
import { PrismaService } from '../../database';
import type { Prisma } from '../../generated/prisma/client';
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
  private readonly logger = new Logger(FeedService.name);
  /** Per replica: after 5 consecutive ranking failures, skip ranking for 30 s (serve the fallback). */
  readonly breaker = new CircuitBreaker('feed-ranking', {
    failureThreshold: 5,
    resetTimeoutMs: 30_000,
  });
  private readonly fallbacks;
  private readonly rankDuration;

  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    private readonly redis: RedisService,
    private readonly listing: VideoListingService,
    private readonly presenter: VideoPresenter,
    @Inject(RANKING_STRATEGY) private readonly strategy: RankingStrategy,
    @Inject(FEED_WEIGHTS) private readonly weights: FeedWeights,
    telemetry: TelemetryService,
  ) {
    this.fallbacks = telemetry.counter(
      'nova_feed_ranking_fallback_total',
      'For-You snapshots served by the non-personalised fallback',
      ['reason'],
    );
    this.rankDuration = telemetry.histogram(
      'nova_feed_ranking_duration_seconds',
      'Duration of For-You ranking (snapshot creation)',
      ['strategy', 'outcome'],
      [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 1.5, 2.5],
    );
  }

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
    const raw = await this.cachedSnapshot(id);
    if (raw) {
      const stored = JSON.parse(raw) as Snapshot;
      if (stored.v !== viewerId) {
        throw this.invalidCursor();
      }
      return stored;
    }
    const now = new Date();
    const { ids, fallback } = await this.rankOrFallback(viewerId, now);
    const snapshot: Snapshot = { v: viewerId, ids };
    if (!this.redis.available) return snapshot;
    try {
      await this.redis.client.set(
        snapshotKey(id),
        JSON.stringify(snapshot),
        'EX',
        fallback ? this.weights.fallbackSnapshotTtlSeconds : this.weights.snapshotTtlSeconds,
      );
    } catch (err) {
      // without Redis the first page still works; deeper pages re-rank at the same offset
      this.logger.warn(`Feed snapshot not stored: ${String(err)}`);
    }
    return snapshot;
  }

  private async cachedSnapshot(id: string): Promise<string | null> {
    if (!this.redis.available) return null;
    try {
      return await this.redis.client.get(snapshotKey(id));
    } catch (err) {
      this.logger.warn(`Feed snapshot cache unavailable: ${String(err)}`);
      return null;
    }
  }

  /**
   * Personalised ranking under a time budget and a circuit breaker. Any failure (timeout, DB error, open
   * circuit) degrades to the non-personalised fallback instead of failing the request: the feed is the
   * product's front door and must stay available while ranking is unhealthy.
   */
  private async rankOrFallback(
    viewerId: string | null,
    now: Date,
  ): Promise<{ ids: string[]; fallback: boolean }> {
    const stop = this.rankDuration.startTimer({ strategy: this.strategy.name });
    try {
      const ranked = await this.breaker.execute(() =>
        withTimeout('feed-ranking', this.weights.rankingTimeoutMs, () =>
          this.strategy.rank({ viewerId, now, size: this.weights.snapshotSize }),
        ),
      );
      stop({ outcome: 'ok' });
      return { ids: ranked.map((item) => item.id), fallback: false };
    } catch (err) {
      const reason =
        err instanceof TimeoutError
          ? 'timeout'
          : err instanceof CircuitOpenError
            ? 'circuit_open'
            : 'error';
      stop({ outcome: reason });
      this.fallbacks.inc({ reason });
      if (reason === 'error') this.logger.error(`Feed ranking failed: ${String(err)}`);
      return { ids: await this.fallbackIds(viewerId, now), fallback: true };
    }
  }

  /** Visible trending-then-fresh videos: one indexed query, no per-viewer signals. */
  private async fallbackIds(viewerId: string | null, now: Date): Promise<string[]> {
    const where: Prisma.VideoWhereInput[] = [
      this.visibility.videoVisibleWhere(viewerId),
      { publishedAt: { lte: now } },
    ];
    if (viewerId) where.push({ authorId: { not: viewerId } });
    const rows = await this.prisma.video.findMany({
      where: { AND: where },
      orderBy: [{ trendingScore: 'desc' }, { publishedAt: 'desc' }, { id: 'desc' }],
      take: this.weights.snapshotSize,
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  private async stillVisible(ids: string[], viewerId: string | null): Promise<string[]> {
    const rows = await this.prisma.video.findMany({
      where: {
        AND: [
          { id: { in: ids } },
          this.visibility.videoVisibleWhere(viewerId),
          // "Not interested" takes effect immediately, even inside an already-cached snapshot.
          ...(viewerId ? [{ feedback: { none: { userId: viewerId } } }] : []),
        ],
      },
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
