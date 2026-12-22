# 0009 – Events: PostgreSQL + BullMQ now, a streaming platform later

**Context.** The platform needs versioned behavioural events (impressions, watch progress, skips, playback errors …)
for analytics and ranking, with idempotency, retries, dead-lettering and replay. Kafka-class infrastructure is the
usual answer at very large scale, but it is a cluster to operate and costs a lot at today's volume.
**Decision.** Clients batch events to `POST /events`. The API validates the envelope and a per-type property
allow-list, stamps `receivedAt`, and enqueues one BullMQ job per batch. The consumer inserts into the append-only
`analytics_events` table with `eventId` as primary key (`skipDuplicates`), so duplicates and redeliveries are no-ops.
Failed jobs retry with exponential backoff and remain in the failed set for 7 days (the dead letter, replayable from
the admin queue tools). If the queue is unavailable, the API inserts directly (same idempotency). Server-side
engagement events are emitted from the authoritative write path; client events never change counters.
**Consequences.** One fewer system to run; events are queryable with SQL immediately; capacity is limited to roughly
low thousands of events per second and 90-day retention. The envelope (`eventId`, `type`, `schemaVersion`,
`occurredAt`, `receivedAt`) is stream-ready: moving to Kafka or a managed stream changes the transport, not the
contract. Triggers: `docs/architecture/CAPACITY_AND_COST.md` §4.
