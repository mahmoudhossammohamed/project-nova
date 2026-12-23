# 0011 – PostgreSQL search until a dedicated engine is justified

**Context.** Search covers users, creators, videos, captions, hashtags, categories and projects, and must respect
privacy, blocks, moderation and deletion. A separate engine (OpenSearch, Meilisearch) adds an indexing pipeline and
a second copy of data that must honour deletions.
**Decision.** Use PostgreSQL trigram (`pg_trgm`, typo-tolerant similarity) and `unaccent`, over GIN indexes on the
source tables. Queries reuse the shared visibility policy, so private, blocked, deleted and removed content can never
be returned, and deletions apply transactionally. Results use an opaque cursor over a bounded, ranked candidate window.
**Consequences.** There is no index lag or deletion-propagation risk, and nothing else to operate. Relevance tuning,
synonyms and multilingual stemming are limited. Move to a dedicated engine, fed from PostgreSQL and rebuildable, when
the triggers in `docs/architecture/CAPACITY_AND_COST.md` §4 fire. See `docs/architecture/SEARCH.md`.
