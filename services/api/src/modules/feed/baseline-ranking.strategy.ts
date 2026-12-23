import { Inject, Injectable } from '@nestjs/common';
import { VisibilityService } from '../../common/privacy';
import { PrismaService } from '../../database';
import type { Prisma } from '../../generated/prisma/client';
import { FEED_WEIGHTS, type FeedWeights } from './feed.config';
import {
  decayedAffinity,
  diversify,
  scoreCandidates,
  type Candidate,
  type RankingSignals,
  type WatchStats,
} from './ranking';
import type { RankedVideo, RankingRequest, RankingStrategy } from './ranking-strategy';

const DAY_MS = 86_400_000;
const TOP_AFFINITY_CATEGORIES = 3;
/** Bound on the negative-feedback memory read per ranking (index: video_feedback(userId, createdAt)). */
const MAX_FEEDBACK_ROWS = 500;
interface NegativeFeedback {
  videoIds: ReadonlySet<string>;
  authorIds: ReadonlySet<string>;
}
const NO_FEEDBACK: NegativeFeedback = { videoIds: new Set(), authorIds: new Set() };
const candidateSelect = {
  id: true,
  authorId: true,
  categoryId: true,
  publishedAt: true,
  viewsCount: true,
  likesCount: true,
  commentsCount: true,
  sharesCount: true,
  savesCount: true,
  trendingScore: true,
} satisfies Prisma.VideoSelect;

/**
 * Transparent heuristic (not machine learning): candidates from followed creators, category affinity,
 * trending and fresh videos are scored by recency decay, normalised engagement, popularity prior, creator
 * and category affinity, then re-ranked for creator diversity with a penalty for already-seen videos.
 * Weights: `FeedWeights` (docs/architecture/FEED_RANKING.md).
 */
@Injectable()
export class BaselineRankingStrategy implements RankingStrategy {
  readonly name = 'baseline-heuristic-v1';

  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    @Inject(FEED_WEIGHTS) private readonly weights: FeedWeights,
  ) {}

  async rank(request: RankingRequest): Promise<RankedVideo[]> {
    const { viewerId, now } = request;
    const w = this.weights;
    const [followedAuthorIds, affinity, feedback] = viewerId
      ? await Promise.all([
          this.followedAuthors(viewerId),
          this.affinityOf(viewerId, now),
          this.negativeFeedback(viewerId),
        ])
      : [new Set<string>(), new Map<string, number>(), NO_FEEDBACK];

    const candidates = await this.candidates(viewerId, now, followedAuthorIds, affinity);
    if (candidates.length === 0) return [];
    const ids = candidates.map((c) => c.id);
    const [seenIds, watch] = await Promise.all([
      viewerId ? this.seen(viewerId, ids, now) : Promise.resolve(new Set<string>()),
      this.watchStats(ids, now),
    ]);

    const signals: RankingSignals = {
      followedAuthorIds,
      affinity,
      watch,
      seenIds,
      notInterestedIds: feedback.videoIds,
      notInterestedAuthorIds: feedback.authorIds,
    };
    return diversify(scoreCandidates(candidates, signals, w, now), w, request.size);
  }

  /** Most recent "Not interested" marks (bounded): hidden videos + demoted creators. */
  private async negativeFeedback(viewerId: string): Promise<NegativeFeedback> {
    const rows = await this.prisma.videoFeedback.findMany({
      where: { userId: viewerId },
      orderBy: { createdAt: 'desc' },
      take: MAX_FEEDBACK_ROWS,
      select: { videoId: true, video: { select: { authorId: true } } },
    });
    return {
      videoIds: new Set(rows.map((row) => row.videoId)),
      authorIds: new Set(rows.map((row) => row.video.authorId)),
    };
  }

  private async followedAuthors(viewerId: string): Promise<Set<string>> {
    const rows = await this.prisma.follow.findMany({
      where: { followerId: viewerId },
      select: { followingId: true },
      take: 5000,
    });
    return new Set(rows.map((row) => row.followingId));
  }

  private async affinityOf(viewerId: string, now: Date): Promise<Map<string, number>> {
    const rows = await this.prisma.userCategoryAffinity.findMany({
      where: { userId: viewerId },
      orderBy: { score: 'desc' },
      take: 20,
    });
    const map = new Map<string, number>();
    for (const row of rows) {
      const value = decayedAffinity(
        row.score,
        row.updatedAt,
        now,
        this.weights.affinityHalfLifeDays,
      );
      if (value > 0.01) map.set(row.categoryId, value);
    }
    return map;
  }

  private async candidates(
    viewerId: string | null,
    now: Date,
    followed: ReadonlySet<string>,
    affinity: ReadonlyMap<string, number>,
  ): Promise<Candidate[]> {
    const w = this.weights;
    const since = new Date(now.getTime() - w.candidateWindowDays * DAY_MS);
    const base: Prisma.VideoWhereInput[] = [
      this.visibility.videoVisibleWhere(viewerId),
      { publishedAt: { lte: now } },
    ];
    if (viewerId) base.push({ authorId: { not: viewerId } });
    const recent: Prisma.VideoWhereInput = { publishedAt: { gte: since } };

    const topCategories = [...affinity.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP_AFFINITY_CATEGORIES)
      .map(([id]) => id);

    const find = (
      source: Candidate['sources'] extends Set<infer S> ? S : never,
      extra: Prisma.VideoWhereInput,
      orderBy: Prisma.VideoOrderByWithRelationInput[],
      take: number,
    ) =>
      take > 0
        ? this.prisma.video
            .findMany({ where: { AND: [...base, extra] }, orderBy, take, select: candidateSelect })
            .then((rows) => rows.map((row) => ({ source, row })))
        : Promise.resolve([]);

    const groups = await Promise.all([
      followed.size > 0
        ? find(
            'following',
            { AND: [recent, { authorId: { in: [...followed] } }] },
            [{ publishedAt: 'desc' }, { id: 'desc' }],
            w.candidatesFollowed,
          )
        : Promise.resolve([]),
      topCategories.length > 0
        ? find(
            'affinity',
            { AND: [recent, { categoryId: { in: topCategories } }] },
            [{ trendingScore: 'desc' }, { id: 'desc' }],
            w.candidatesAffinity,
          )
        : Promise.resolve([]),
      find(
        'trending',
        { trendingScore: { gt: 0 } },
        [{ trendingScore: 'desc' }, { id: 'desc' }],
        w.candidatesTrending,
      ),
      find('fresh', recent, [{ publishedAt: 'desc' }, { id: 'desc' }], w.candidatesFresh),
    ]);

    const merged = new Map<string, Candidate>();
    for (const { source, row } of groups.flat()) {
      const existing = merged.get(row.id);
      if (existing) {
        existing.sources.add(source);
        continue;
      }
      merged.set(row.id, {
        ...row,
        publishedAt: row.publishedAt as Date,
        sources: new Set([source]),
      });
    }
    return [...merged.values()];
  }

  private async seen(viewerId: string, ids: string[], now: Date): Promise<Set<string>> {
    const since = new Date(now.getTime() - this.weights.seenWindowDays * DAY_MS);
    const rows = await this.prisma.videoView.findMany({
      where: { viewerId, videoId: { in: ids }, createdAt: { gte: since } },
      select: { videoId: true },
      distinct: ['videoId'],
    });
    return new Set(rows.map((row) => row.videoId));
  }

  private async watchStats(ids: string[], now: Date): Promise<Map<string, WatchStats>> {
    const since = new Date(now.getTime() - 30 * DAY_MS);
    const rows = await this.prisma.videoView.groupBy({
      by: ['videoId', 'completed'],
      where: { videoId: { in: ids }, createdAt: { gte: since } },
      _count: { _all: true },
    });
    const stats = new Map<string, WatchStats>();
    for (const row of rows) {
      const entry = stats.get(row.videoId) ?? { views: 0, completed: 0 };
      entry.views += row._count._all;
      if (row.completed) entry.completed += row._count._all;
      stats.set(row.videoId, entry);
    }
    return stats;
  }
}
