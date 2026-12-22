# 0010 – Scale by stateless replicas; defer read replicas and sharding until measured triggers

**Context.** Load tests (BENCHMARKS §3–4) saturate one Node event loop at about 45 req/s on the dev box. The CPU
profile shows no dominant hotspot, the database is not the bottleneck at this scale, and raising the pool size did
not help.
**Decision.** Scale the API horizontally: it is stateless, with Socket.IO on the Redis adapter and background work in
BullMQ. Keep one PostgreSQL primary with a synchronous standby for HA. Add, in order and only on their trigger: a
connection pooler, read replicas for feed, search and analytics reads, event-table partitioning, and a separate cache
Redis. Sharding is explicitly out of scope until single-primary write capacity is exhausted after those steps
(thresholds in `docs/architecture/CAPACITY_AND_COST.md` §4).
**Consequences.** The simplest possible operations today and a clear, ordered evolution path. Hot-row contention on
viral videos is handled with counter batching or sharded counters, not database sharding.
