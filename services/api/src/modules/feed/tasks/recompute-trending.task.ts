import { Inject, Injectable, Logger } from '@nestjs/common';
import { JOBS } from '@nova/shared-contracts';
import {
  MaintenanceTask,
  type MaintenanceTaskHandler,
} from '../../../common/maintenance';
import { RedisService } from '../../../common/redis';
import { PrismaService } from '../../../database';
import { FEED_WEIGHTS, type FeedWeights } from '../feed.config';

/**
 * `recompute-trending`: writes the hot score used by trending lists and the "trending" ranking candidates:
 *
 *   trendingScore = ln(1 + views + 3·likes + 4·comments + 5·shares + 4·saves) · 0.5^(ageHours / halfLife)
 *
 * for videos published inside the trending window; older / unpublished / deleted videos are reset to 0.
 * Lifetime counters + exponential age decay – simple, cheap (one UPDATE) and deterministic.
 */
@Injectable()
@MaintenanceTask({ job: JOBS.RECOMPUTE_TRENDING })
export class RecomputeTrendingTask implements MaintenanceTaskHandler {
  private readonly logger = new Logger(RecomputeTrendingTask.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @Inject(FEED_WEIGHTS) private readonly weights: FeedWeights,
  ) {}

  async run(): Promise<{ updated: number; reset: number }> {
    const release = await this.redis.tryLock('maintenance:recompute-trending', 10 * 60_000);
    if (!release) return { updated: 0, reset: 0 };
    try {
      return await this.recompute();
    } finally {
      await release();
    }
  }

  async recompute(): Promise<{ updated: number; reset: number }> {
    const halfLife = this.weights.trendingHalfLifeHours;
    const windowDays = this.weights.trendingWindowDays;
    const updated = await this.prisma.$executeRaw`
      UPDATE videos SET "trendingScore" = LN(1 + "viewsCount" + 3 * "likesCount" + 4 * "commentsCount"
          + 5 * "sharesCount" + 4 * "savesCount")
        * POWER(0.5, EXTRACT(EPOCH FROM (now() - "publishedAt")) / 3600.0 / ${halfLife}::float8)
      WHERE "deletedAt" IS NULL AND "publishedAt" IS NOT NULL
        AND "publishedAt" > now() - make_interval(days => ${windowDays}::int)`;
    const reset = await this.prisma.$executeRaw`
      UPDATE videos SET "trendingScore" = 0
      WHERE "trendingScore" <> 0 AND ("deletedAt" IS NOT NULL OR "publishedAt" IS NULL
        OR "publishedAt" <= now() - make_interval(days => ${windowDays}::int))`;
    if (updated + reset > 0) this.logger.log(`trending: ${updated} scored, ${reset} reset`);
    return { updated, reset };
  }
}
