import type { FeedWeights } from './feed.config';

/**
 * Pure scoring functions of the baseline "For You" ranking. No I/O, so they are unit-testable and the
 * numbers in docs/architecture/FEED_RANKING.md can be reproduced by hand. This is a **heuristic**, not ML.
 */

/** Everything the scorer needs to know about one candidate video. */
export interface Candidate {
  id: string;
  authorId: string;
  categoryId: string | null;
  publishedAt: Date;
  viewsCount: number;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  savesCount: number;
  trendingScore: number;
  /** Candidate sources that produced the video (informational + `following` boost). */
  sources: Set<'following' | 'affinity' | 'trending' | 'fresh'>;
}

/** Per-video watch statistics (last 30 days). */
export interface WatchStats {
  views: number;
  completed: number;
}

export interface RankingSignals {
  /** Authors the viewer follows. */
  followedAuthorIds: ReadonlySet<string>;
  /** Time-decayed category affinity of the viewer (raw scores). */
  affinity: ReadonlyMap<string, number>;
  watch: ReadonlyMap<string, WatchStats>;
  /** Videos the viewer already watched inside the seen window. */
  seenIds: ReadonlySet<string>;
}

export interface ScoreBreakdown {
  recency: number;
  engagement: number;
  popularity: number;
  following: number;
  affinity: number;
  total: number;
}

export interface ScoredCandidate {
  candidate: Candidate;
  seen: boolean;
  breakdown: ScoreBreakdown;
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** `0.5 ^ (age / halfLife)`: 1 for a brand-new video, 0.5 after one half-life. */
export function recencyScore(publishedAt: Date, now: Date, halfLifeHours: number): number {
  const ageHours = Math.max(0, (now.getTime() - publishedAt.getTime()) / 3_600_000);
  return Math.pow(0.5, ageHours / Math.max(halfLifeHours, 0.001));
}

/**
 * Engagement per view, smoothed so tiny samples do not dominate:
 * `(likes + 2·saves + 2·shares + 1.5·comments + completed) / (views + 20)`, saturating at 0.5 → 1.
 * `completed` is the number of watches that reached the end (retention signal).
 */
export function engagementScore(candidate: Candidate, watch: WatchStats | undefined): number {
  const views = Math.max(candidate.viewsCount, watch?.views ?? 0);
  const weighted =
    candidate.likesCount +
    2 * candidate.savesCount +
    2 * candidate.sharesCount +
    1.5 * candidate.commentsCount +
    (watch?.completed ?? 0);
  return clamp01(weighted / (views + 20) / 0.5);
}

/** Highest decayed affinity value, used to normalise affinity into 0..1. */
export function maxAffinity(affinity: ReadonlyMap<string, number>): number {
  let max = 0;
  for (const value of affinity.values()) max = Math.max(max, value);
  return max;
}

/** Scores every candidate (no diversity yet). */
export function scoreCandidates(
  candidates: Candidate[],
  signals: RankingSignals,
  weights: FeedWeights,
  now: Date,
): ScoredCandidate[] {
  const maxTrending = Math.max(0, ...candidates.map((c) => c.trendingScore));
  const maxAff = maxAffinity(signals.affinity);
  return candidates.map((candidate) => {
    const recency = recencyScore(candidate.publishedAt, now, weights.recencyHalfLifeHours);
    const engagement = engagementScore(candidate, signals.watch.get(candidate.id));
    const popularity = maxTrending > 0 ? clamp01(candidate.trendingScore / maxTrending) : 0;
    const following = signals.followedAuthorIds.has(candidate.authorId) ? 1 : 0;
    const affinity =
      maxAff > 0 && candidate.categoryId
        ? clamp01((signals.affinity.get(candidate.categoryId) ?? 0) / maxAff)
        : 0;
    const total =
      weights.recency * recency +
      weights.engagement * engagement +
      weights.popularity * popularity +
      weights.following * following +
      weights.affinity * affinity;
    return {
      candidate,
      seen: signals.seenIds.has(candidate.id),
      breakdown: { recency, engagement, popularity, following, affinity, total },
    };
  });
}

/**
 * Greedy diversity re-ranking: repeatedly pick the best remaining item, where every earlier pick of the same
 * creator lowers the score of the next one by `creatorRepeatPenalty`. Already-seen videos are only used after
 * every unseen one (and carry `seenPenalty`). Deterministic: ties break on the video id.
 */
export function diversify(
  scored: ScoredCandidate[],
  weights: FeedWeights,
  size: number,
): Array<{ id: string; score: number }> {
  const result: Array<{ id: string; score: number }> = [];
  const perAuthor = new Map<string, number>();
  const pool = [...scored];
  const adjusted = (item: ScoredCandidate): number =>
    item.breakdown.total -
    weights.creatorRepeatPenalty * (perAuthor.get(item.candidate.authorId) ?? 0) -
    (item.seen ? weights.seenPenalty : 0);

  const better = (a: ScoredCandidate, b: ScoredCandidate): boolean => {
    if (a.seen !== b.seen) return !a.seen;
    const scoreA = adjusted(a);
    const scoreB = adjusted(b);
    return scoreA !== scoreB ? scoreA > scoreB : a.candidate.id > b.candidate.id;
  };

  while (result.length < size && pool.length > 0) {
    let bestIndex = 0;
    for (let i = 1; i < pool.length; i++) if (better(pool[i], pool[bestIndex])) bestIndex = i;
    const [picked] = pool.splice(bestIndex, 1);
    result.push({ id: picked.candidate.id, score: adjusted(picked) });
    perAuthor.set(picked.candidate.authorId, (perAuthor.get(picked.candidate.authorId) ?? 0) + 1);
  }
  return result;
}

/** Affinity after lazy exponential decay (`halfLifeDays` since it was last updated). */
export function decayedAffinity(
  score: number,
  updatedAt: Date,
  now: Date,
  halfLifeDays: number,
): number {
  const ageDays = Math.max(0, (now.getTime() - updatedAt.getTime()) / 86_400_000);
  return score * Math.pow(0.5, ageDays / Math.max(halfLifeDays, 0.001));
}
