# Architecture decision records

Short, dated records of significant decisions (context → decision → consequences). New decisions get the next number;
superseded ones are marked, never deleted.

| #                                                       | Decision                                                                | Status   |
| ------------------------------------------------------- | ----------------------------------------------------------------------- | -------- |
| [0001](0001-monorepo-npm-workspaces.md)                 | Monorepo with npm workspaces; Flutter managed by pub                    | Accepted |
| [0002](0002-modular-monolith-api.md)                    | NestJS modular monolith + separate video worker                         | Accepted |
| [0003](0003-direct-to-storage-uploads.md)               | Direct-to-storage signed uploads, HLS + MP4 fallback                    | Accepted |
| [0004](0004-auth-token-model.md)                        | JWT access + rotating opaque refresh tokens; restricted accounts        | Accepted |
| [0005](0005-baseline-feed-ranking.md)                   | Explicit, replaceable baseline ranking (no ML claims)                   | Accepted |
| [0006](0006-moderation-advisory-automation.md)          | Case-based moderation; automation is advisory                           | Accepted |
| [0007](0007-dev-defaults-and-licence.md)                | Local-storage dev default, optional S3 profile, MIT licence placeholder | Accepted |
| [0008](0008-redis-degradation-policy.md)                | Redis never required for correctness; explicit outage policy per use    | Accepted |
| [0009](0009-events-postgres-bullmq-before-streaming.md) | Events on PostgreSQL + BullMQ; streaming platform behind triggers       | Accepted |
| [0010](0010-scale-out-before-sharding.md)               | Stateless replicas first; replicas, partitioning, sharding on triggers  | Accepted |
| [0011](0011-postgres-search-first.md)                   | PostgreSQL trigram search until a dedicated engine is justified         | Accepted |
| [0012](0012-defer-organization-tenancy.md)              | Defer organisation tenancy; individuals are never tenants               | Accepted |
