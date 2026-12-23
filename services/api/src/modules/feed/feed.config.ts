import { Logger } from '@nestjs/common';

/**
 * Tunable weights of the baseline ranking (docs/architecture/FEED_RANKING.md). Override with the optional
 * `FEED_RANKING_WEIGHTS` environment variable (JSON object, any subset of the keys of `FeedWeights`).
 */
export interface FeedWeights {
  /** Hours after which the recency component halves. */
  recencyHalfLifeHours: number;
  recency: number;
  engagement: number;
  popularity: number;
  /** Boost for a followed creator. */
  following: number;
  /** Boost scaled by the viewer's category affinity (0..1 normalised). */
  affinity: number;
  /** Subtracted per earlier video of the same creator inside the same page (diversity). */
  creatorRepeatPenalty: number;
  /** Subtracted when the viewer saw the video recently but seen filtering is off for the candidate. */
  seenPenalty: number;
  /** Days after which a category affinity loses half of its weight. */
  affinityHalfLifeDays: number;
  /** Candidate pool sizes per source. */
  candidatesFollowed: number;
  candidatesAffinity: number;
  candidatesTrending: number;
  candidatesFresh: number;
  /** Candidates only come from the last N days (except trending). */
  candidateWindowDays: number;
  /** Number of ranked videos kept in a snapshot (the maximum depth of `for-you`). */
  snapshotSize: number;
  /** Half-life (hours) and window (days) of the trending score. */
  trendingHalfLifeHours: number;
  trendingWindowDays: number;
  /** How long a ranked snapshot stays valid for cursors (seconds). */
  snapshotTtlSeconds: number;
  /** Seen-video memory (days) used to exclude/penalise already viewed videos. */
  seenWindowDays: number;
  /** Subtracted from videos of creators the viewer marked "Not interested" on. */
  notInterestedAuthorPenalty: number;
  /** Subtracted per earlier video of the same category inside the snapshot (topic diversity). */
  categoryRepeatPenalty: number;
  /** Every N-th slot goes to the best exploration (trending/fresh-only) candidate; 0 disables. */
  explorationEvery: number;
  /** Ranking budget (ms); beyond it the feed serves the non-personalised fallback. */
  rankingTimeoutMs: number;
  /** TTL (s) of a fallback snapshot: short so personalisation returns quickly after recovery. */
  fallbackSnapshotTtlSeconds: number;
}

export const DEFAULT_FEED_WEIGHTS: FeedWeights = {
  recencyHalfLifeHours: 48,
  recency: 0.35,
  engagement: 0.3,
  popularity: 0.1,
  following: 0.25,
  affinity: 0.25,
  creatorRepeatPenalty: 0.15,
  seenPenalty: 0.5,
  affinityHalfLifeDays: 30,
  candidatesFollowed: 150,
  candidatesAffinity: 150,
  candidatesTrending: 100,
  candidatesFresh: 100,
  candidateWindowDays: 30,
  snapshotSize: 200,
  trendingHalfLifeHours: 72,
  trendingWindowDays: 30,
  snapshotTtlSeconds: 900,
  seenWindowDays: 30,
  notInterestedAuthorPenalty: 0.3,
  categoryRepeatPenalty: 0.05,
  explorationEvery: 8,
  rankingTimeoutMs: 1500,
  fallbackSnapshotTtlSeconds: 60,
};

export const FEED_WEIGHTS = Symbol('FEED_WEIGHTS');

/** Per-interaction increments of `UserCategoryAffinity.score` (capped at `AFFINITY_MAX`). */
export const AFFINITY_EVENT_WEIGHTS = {
  view: 0.2,
  completedView: 0.6,
  like: 1,
  save: 1.5,
  share: 1,
  /** Negative: "Not interested" cools the category down (the score is floored at 0). */
  notInterested: -2,
} as const;
export const AFFINITY_MAX = 50;

export function loadFeedWeights(
  raw: string | undefined = process.env.FEED_RANKING_WEIGHTS,
): FeedWeights {
  const weights = { ...DEFAULT_FEED_WEIGHTS };
  if (!raw) return weights;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const key of Object.keys(DEFAULT_FEED_WEIGHTS) as Array<keyof FeedWeights>) {
      const value = parsed[key];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) weights[key] = value;
    }
  } catch {
    new Logger('FeedConfig').warn('FEED_RANKING_WEIGHTS is not valid JSON – using the defaults');
  }
  return weights;
}
