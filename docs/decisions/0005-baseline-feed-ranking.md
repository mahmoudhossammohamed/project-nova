# 0005 – Baseline feed ranking (not machine learning)

**Context.** A personalised feed is needed from day one, but there is no interaction history to train a model and a pseudo-ML claim would be dishonest.
**Decision.** Ship a transparent, deterministic scoring strategy behind a `RankingStrategy` interface: candidate generation from followed creators, category affinity, trending and fresh content; scoring by recency decay, normalised engagement (completion, likes, comments, shares, saves per view), popularity prior, category/creator affinity and a diversity/penalty step (already seen, same creator streaks). Weights are configuration. The algorithm is documented in `docs/architecture/FEED_RANKING.md` and labelled as a heuristic.
**Consequences.** Predictable and debuggable; replaceable by an ML recommender later without touching controllers.
