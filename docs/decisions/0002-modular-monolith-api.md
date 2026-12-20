# 0002 – Modular monolith API + separate video worker

**Context.** The domain is broad (auth, social graph, feed, messaging, moderation…) but the team is small; CPU-heavy FFmpeg work must not affect API latency.
**Decision.** A single NestJS application with strict module boundaries, stateless replicas, Redis-backed sockets/queues, and a separate `video-worker` process that consumes BullMQ jobs and reports back through authenticated internal HTTP callbacks (the worker has no database credentials).
**Consequences.** Simple deployment and transactions across modules; modules can later be extracted because they communicate via services/queues, not tables of other modules. Worker scales independently.
