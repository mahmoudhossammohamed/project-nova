import { DEFAULT_FEED_WEIGHTS } from './feed.config';
import {
  decayedAffinity,
  diversify,
  engagementScore,
  recencyScore,
  scoreCandidates,
  type Candidate,
  type RankingSignals,
} from './ranking';

const NOW = new Date('2025-01-10T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

const cand = (id: string, overrides: Partial<Candidate> = {}): Candidate => ({
  id,
  authorId: `author-${id}`,
  categoryId: null,
  publishedAt: hoursAgo(1),
  viewsCount: 0,
  likesCount: 0,
  commentsCount: 0,
  sharesCount: 0,
  savesCount: 0,
  trendingScore: 0,
  sources: new Set(['fresh']),
  ...overrides,
});

const signals = (overrides: Partial<RankingSignals> = {}): RankingSignals => ({
  followedAuthorIds: new Set(),
  affinity: new Map(),
  watch: new Map(),
  seenIds: new Set(),
  ...overrides,
});

const W = DEFAULT_FEED_WEIGHTS;

describe('recencyScore', () => {
  it('is 1 when new and halves every half-life', () => {
    expect(recencyScore(NOW, NOW, 48)).toBe(1);
    expect(recencyScore(hoursAgo(48), NOW, 48)).toBeCloseTo(0.5);
    expect(recencyScore(hoursAgo(96), NOW, 48)).toBeCloseTo(0.25);
  });
  it('treats future dates as brand new', () => {
    expect(recencyScore(new Date(NOW.getTime() + 1000), NOW, 48)).toBe(1);
  });
});

describe('engagementScore', () => {
  it('is smoothed: one like on one view does not saturate', () => {
    expect(engagementScore(cand('a', { viewsCount: 1, likesCount: 1 }), undefined)).toBeLessThan(
      0.2,
    );
  });
  it('grows with engagement per view and stays in 0..1', () => {
    const low = engagementScore(cand('a', { viewsCount: 1000, likesCount: 10 }), undefined);
    const high = engagementScore(
      cand('b', { viewsCount: 1000, likesCount: 400, savesCount: 300 }),
      undefined,
    );
    expect(high).toBeGreaterThan(low);
    expect(high).toBeLessThanOrEqual(1);
    expect(engagementScore(cand('c'), undefined)).toBe(0);
  });
  it('counts completed watches', () => {
    const c = cand('a', { viewsCount: 100 });
    expect(engagementScore(c, { views: 100, completed: 50 })).toBeGreaterThan(
      engagementScore(c, undefined),
    );
  });
});

describe('scoreCandidates', () => {
  it('prefers newer videos when everything else is equal', () => {
    const [old, fresh] = scoreCandidates(
      [cand('old', { publishedAt: hoursAgo(200) }), cand('new')],
      signals(),
      W,
      NOW,
    );
    expect(fresh.breakdown.total).toBeGreaterThan(old.breakdown.total);
  });

  it('boosts followed creators and category affinity', () => {
    const items = scoreCandidates(
      [cand('plain'), cand('followed'), cand('liked', { categoryId: 'cat' })],
      signals({
        followedAuthorIds: new Set(['author-followed']),
        affinity: new Map([['cat', 10]]),
      }),
      W,
      NOW,
    );
    const [plain, followed, liked] = items.map((i) => i.breakdown.total);
    expect(followed - plain).toBeCloseTo(W.following);
    expect(liked - plain).toBeCloseTo(W.affinity);
  });

  it('normalises popularity against the best candidate', () => {
    const items = scoreCandidates(
      [cand('a', { trendingScore: 10 }), cand('b', { trendingScore: 5 })],
      signals(),
      W,
      NOW,
    );
    expect(items[0].breakdown.popularity).toBe(1);
    expect(items[1].breakdown.popularity).toBe(0.5);
  });
});

describe('diversify', () => {
  it('spreads creators: a repeat creator is pushed behind a slightly weaker one', () => {
    const same = { authorId: 'same' };
    const scored = scoreCandidates(
      [
        cand('a', { ...same, publishedAt: hoursAgo(1) }),
        cand('b', { ...same, publishedAt: hoursAgo(2) }),
        cand('c', { publishedAt: hoursAgo(6) }),
      ],
      signals(),
      { ...W, creatorRepeatPenalty: 0.5 },
      NOW,
    );
    expect(diversify(scored, { ...W, creatorRepeatPenalty: 0.5 }, 3).map((r) => r.id)).toEqual([
      'a',
      'c',
      'b',
    ]);
  });

  it('puts seen videos after every unseen one and is deterministic', () => {
    const run = () =>
      diversify(
        scoreCandidates(
          [cand('seen'), cand('x', { publishedAt: hoursAgo(300) })],
          signals({ seenIds: new Set(['seen']) }),
          W,
          NOW,
        ),
        W,
        10,
      ).map((r) => r.id);
    expect(run()).toEqual(['x', 'seen']);
    expect(run()).toEqual(run());
  });

  it('respects the size limit and never repeats an id', () => {
    const many = Array.from({ length: 30 }, (_, i) => cand(`v${i}`, { authorId: `a${i % 3}` }));
    const ids = diversify(scoreCandidates(many, signals(), W, NOW), W, 20).map((r) => r.id);
    expect(ids).toHaveLength(20);
    expect(new Set(ids).size).toBe(20);
  });
});

describe('decayedAffinity', () => {
  it('halves after the half-life', () => {
    expect(decayedAffinity(8, hoursAgo(24 * 30), NOW, 30)).toBeCloseTo(4);
    expect(decayedAffinity(8, NOW, NOW, 30)).toBe(8);
  });
});
