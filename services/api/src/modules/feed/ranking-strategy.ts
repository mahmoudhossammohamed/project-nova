/** Contract between the feed controller and whatever produces the "For You" order. */
export interface RankingRequest {
  /** `null` for anonymous callers (no personalisation, only trending + fresh candidates). */
  viewerId: string | null;
  now: Date;
  /** Maximum number of ranked videos to return. */
  size: number;
}

export interface RankedVideo {
  id: string;
  score: number;
}

/**
 * Produces an ordered list of **visible** video ids for a viewer. The baseline heuristic lives in
 * `BaselineRankingStrategy`; an ML recommender can replace it by binding another provider to
 * `RANKING_STRATEGY` without touching controllers (docs/decisions/0005, docs/architecture/FEED_RANKING.md).
 */
export interface RankingStrategy {
  readonly name: string;
  rank(request: RankingRequest): Promise<RankedVideo[]>;
}

export const RANKING_STRATEGY = Symbol('RANKING_STRATEGY');
