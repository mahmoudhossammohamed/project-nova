import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database';
import type { Prisma } from '../../generated/prisma/client';
import { AFFINITY_MAX } from '../feed/feed.config';

type Db = PrismaService | Prisma.TransactionClient;

/**
 * Maintains `UserCategoryAffinity`: a per-user, per-category interest score that grows with views, likes,
 * saves and shares (capped) and decays lazily at read time (`affinityHalfLifeDays`, see the feed ranker).
 */
@Injectable()
export class AffinityService {
  constructor(private readonly prisma: PrismaService) {}

  /** Atomic upsert; the score never drops below 0 nor exceeds `AFFINITY_MAX`. */
  async bump(
    userId: string,
    categoryId: string | null,
    delta: number,
    db: Db = this.prisma,
  ): Promise<void> {
    if (!categoryId || delta === 0) return;
    await db.$executeRaw`
      INSERT INTO user_category_affinities ("userId", "categoryId", score, "updatedAt")
      VALUES (${userId}::uuid, ${categoryId}::uuid, LEAST(GREATEST(${delta}::float8, 0), ${AFFINITY_MAX}::float8), now())
      ON CONFLICT ("userId", "categoryId") DO UPDATE
      SET score = LEAST(GREATEST(user_category_affinities.score + ${delta}::float8, 0), ${AFFINITY_MAX}::float8),
          "updatedAt" = now()`;
  }
}
