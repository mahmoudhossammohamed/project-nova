# Deployment

This guide takes a fresh Linux host (or VM) to a running, TLS-terminated PROJECT_NOVA stack with backups and
monitoring. The reference topology is **single host, Docker Compose** (`docker-compose.prod.yml`); the same images run
unchanged on any container platform (see [Scaling](#scaling-beyond-one-host)).

> **Verification status.** The production compose file was booted locally with generated secrets and local storage:
> all services reached `healthy`, the API and admin answered through Caddy over TLS (internal CA), `/metrics` and
> `/api/v1/internal/*` were blocked at the edge, `/metrics` was scrapeable inside the network with the token, and
> a backup + restore drill succeeded against that stack. **Not** verified in this repository: public ACME
> certificates, S3/CloudFront/Cloudflare (the JSON policies are examples), SMTP and FCM delivery, the GitHub Actions
> workflows on GitHub itself, and the Grafana/Prometheus containers (only the alert rules were validated with
> `promtool`, the Caddyfile with `caddy validate`).

```
Internet ─▶ Caddy :80/:443 (TLS, headers, body limit) ─┬─▶ api :3000 (REST + Socket.IO) ─▶ PostgreSQL, Redis
                                                       └─▶ admin :3001 (Next.js BFF)    ─▶ api
                              worker (FFmpeg) ─▶ api :3000 (internal callbacks) / Redis (BullMQ) / object storage
```

## 1. Prerequisites

| Item         | Requirement                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| Host         | Linux x86-64, 4 vCPU / 8 GB RAM minimum (the worker is configured for 2 CPU / 2 GB by default)               |
| Software     | Docker Engine 24+ with Compose v2                                                                            |
| DNS          | `A`/`AAAA` records for the API host and the admin host pointing at the server                                |
| Ports        | 80 and 443 (TCP and UDP/443 for HTTP/3) reachable from the internet; nothing else is published               |
| Object store | An S3-compatible bucket (AWS S3, R2, MinIO, SeaweedFS …) — or accept single-node `local` storage             |
| SMTP         | A transactional mail account (verification and password-reset mail; `console` mail is refused in production) |
| Registry     | The images from `release.yml` on GHCR, or build locally (section 5)                                          |

## 2. Configure

```bash
git clone <your fork> /opt/nova && cd /opt/nova
cp .env.production.example .env.production && chmod 600 .env.production
```

Replace **every** placeholder (`REPLACE_WITH_…`, `example.com`). Generate secrets with `openssl rand -base64 48` (hex for
the database/Redis passwords). `${VAR:?}` guards in the compose file make the stack refuse to start while a required value
is missing, and the apps refuse placeholder or short secrets. Full list: [`ENVIRONMENT_SETUP.md`](ENVIRONMENT_SETUP.md).

Decisions you must make:

- **Images** – set `NOVA_IMAGE_REPO` (e.g. `ghcr.io/<owner>/<repo>`) and `NOVA_VERSION` (a release tag without the
  leading `v`, never `latest`). For digest pinning set `NOVA_API_IMAGE`, `NOVA_API_MIGRATE_IMAGE`, `NOVA_WORKER_IMAGE`,
  `NOVA_ADMIN_IMAGE` to `…@sha256:<digest>` (`docker buildx imagetools inspect <image>:<tag>`); do the same for
  `POSTGRES_IMAGE`, `REDIS_IMAGE`, `CADDY_IMAGE` (the defaults are minor-version tags).
- **Storage** – `STORAGE_PROVIDER=s3` plus `S3_*` (and `CDN_BASE_URL` once a CDN exists). `local` works for one host
  only: set `STORAGE_ALLOW_LOCAL_IN_PRODUCTION=true`, raise `API_MAX_BODY` to the largest upload (uploads then pass through
  Caddy and the API), and back up the `nova_media` volume yourself.
- **Hosts** – `API_DOMAIN`, `ADMIN_DOMAIN`, `API_PUBLIC_URL`, `APP_PUBLIC_URL`, `CORS_ORIGINS` (the admin and web origins;
  no `*`).
- **Mobile** – build the apps against `API_PUBLIC_URL` (see [`STORE_RELEASE.md`](STORE_RELEASE.md)).

Validate before starting:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml config -q && echo OK
```

## 3. Start

```bash
export COMPOSE_FILE=docker-compose.prod.yml COMPOSE_ENV_FILES=.env.production   # optional shorthand
docker compose --env-file .env.production -f docker-compose.prod.yml pull
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --wait
docker compose --env-file .env.production -f docker-compose.prod.yml ps
```

Start-up order is enforced: PostgreSQL and Redis healthy → `migrate` (one-shot `prisma migrate deploy`) exits 0 → API →
worker, admin → Caddy. Caddy obtains Let's Encrypt certificates on first request; the DNS records must already point at
the host.

Check:

```bash
curl -fsS https://api.example.com/health/ready      # {"status":"ok","details":{"database":…,"redis":…}}
curl -fsSI https://admin.example.com/login          # 200
```

Create the first administrator and seed the generic categories and default settings (idempotent). The seed is a
`tsx` script that is not part of the runtime images, so run it once from a checkout (`npm ci`) through an SSH tunnel
or from the server with temporary access to the database:

```bash
SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='<strong password>' NODE_ENV=production \
  DATABASE_URL='postgresql://…@127.0.0.1:5432/nova' npm run prisma:seed -w @nova/api
```

Weak or placeholder passwords are refused in production. The seed prints what it created; omit the admin variables to
seed only categories and settings.

## 4. What the stack does

| Service                 | Role and hardening                                                                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `caddy`                 | Only published ports (80, 443). Auto-TLS, HSTS and security headers, request-body limit, `/metrics` and `/api/v1/internal*` answer 404, WebSocket upgrade, access log. Volumes `nova_caddy_data/config` keep certificates across restarts |
| `api`                   | Non-root, read-only root filesystem, `cap_drop: ALL`, healthcheck on `/health/ready`, memory/CPU limits, `TRUST_PROXY=1`                                                                                                                  |
| `video-worker`          | FFmpeg jobs; `stop_grace_period: 75s` > `WORKER_SHUTDOWN_GRACE_SECONDS` (60) so running jobs finish or are returned to the queue on deploy; scratch volume `nova_worker_work`                                                             |
| `admin`                 | Next.js standalone server talking to the API over the private network                                                                                                                                                                     |
| `postgres`              | Not published; volume `nova_postgres`; TCP healthcheck                                                                                                                                                                                    |
| `redis`                 | Not published; `requirepass`, AOF persistence in `nova_redis`; BullMQ needs `noeviction`                                                                                                                                                  |
| `migrate`               | One-shot; the API does not start until it succeeded                                                                                                                                                                                       |
| `prometheus`, `grafana` | Optional profile `monitoring`, bound to `127.0.0.1` only                                                                                                                                                                                  |

Networks: `edge` (Caddy ↔ API/admin), `data` (internal: PostgreSQL, Redis, API, worker, migrate — no route to the
internet) and `egress` (the worker's outbound access to object storage). If your Docker cannot resolve container names on
internal networks (observed in nested/sandboxed Docker), set `NOVA_DATA_NETWORK_INTERNAL=false` — a rehearsal-only
workaround, never in production.

## 5. Build images yourself (no registry)

```bash
export COMPOSE_PARALLEL_LIMIT=1       # build one image at a time on small hosts
NOVA_IMAGE_REPO=nova-local NOVA_VERSION=local \
  docker compose --env-file .env.production -f docker-compose.prod.yml build
```

Set `NOVA_IMAGE_REPO=nova-local` and `NOVA_VERSION=local` in `.env.production` and use `up -d --wait --no-build`. The four
images take ≈ 3.5 GB of disk; prune the build cache afterwards (`docker builder prune -af`).

## 6. Releases and upgrades

Release process (maintainers):

1. `main` is green (`ci` workflow: node, admin, mobile, docker, security).
2. Tag: `git tag -s v1.2.0 -m "v1.2.0" && git push origin v1.2.0`.
3. `release.yml` builds and pushes `api`, `api-migrate`, `worker`, `admin` to GHCR (using only `GITHUB_TOKEN`) and creates a
   GitHub release with generated notes and `openapi.json`.
4. Make the GHCR packages readable by the server (package visibility, or `docker login ghcr.io` with a read-only token).

Upgrade on the server:

```bash
cd /opt/nova && git pull --ff-only          # compose file / Caddyfile changes
infrastructure/deployment/backup-postgres.sh # always take a fresh backup first
sed -i 's/^NOVA_VERSION=.*/NOVA_VERSION=1.2.0/' .env.production
docker compose --env-file .env.production -f docker-compose.prod.yml pull
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --wait
```

The `migrate` job runs the new migrations before the new API starts. Migrations are written to be backwards compatible
with the previous release; **rollback** = set the previous `NOVA_VERSION` and `up -d` again (never roll the database
back without restoring from a backup). Workers drain for up to 75 s on `up -d`.

## Backups and restore

What to protect: PostgreSQL (system of record), the object-storage bucket (media), `.env.production` (store it in a
password manager/secret store, not only on the server). Redis is rebuildable.

```bash
# daily, from cron (host): logical dump, sha256, 14-day retention (BACKUP_RETENTION_DAYS), keep ≥ 3 (BACKUP_MIN_KEEP)
17 2 * * * cd /opt/nova && BACKUP_POST_HOOK='aws s3 cp "$1" s3://my-backups/nova/' infrastructure/deployment/backup-postgres.sh >> /var/log/nova-backup.log 2>&1
```

- `backup-postgres.sh` runs `pg_dump --format=custom` **inside the postgres container** by default (`NOVA_PG_MODE=compose`);
  `NOVA_PG_MODE=direct` + `PGHOST/PGUSER/PGPASSWORD/PGDATABASE` uses client tools on the host (managed databases). A dump
  that cannot be listed is rejected; files are mode 600 in `./backups` (`BACKUP_DIR`).
- Copy backups **off the host** (`BACKUP_POST_HOOK`: `aws s3 cp`, `rclone copy`, `restic backup`). Managed PostgreSQL
  with point-in-time recovery is the better primary strategy; logical dumps remain a useful portable second copy.
- Media: enable bucket versioning and cross-region replication (or your provider's equivalent), see
  [`infrastructure/deployment/object-storage`](../infrastructure/deployment/object-storage).

### Restore drill

Run monthly and after every infrastructure change. It restores the newest dump into a throw-away database, compares the
applied migrations with the repository, checks the core tables, prints row counts and drops the scratch database; the
live database is never touched.

```bash
infrastructure/deployment/restore-drill.sh            # newest dump in ./backups
```

Output (abridged) of the run against the booted production stack (empty database) and of a run against a migrated and
seeded scratch database: the drill logs the dump it uses, `migrations recorded: N (repository: N)`, the row counts of
the restored copy, `DRILL PASSED` and `scratch database dropped`. It exits non-zero on any mismatch.

The same drill against a migrated + seeded development database restored 1 user and passed.

### Disaster recovery

1. Provision a host, restore `.env.production`, `docker compose … up -d postgres redis`.
2. `docker compose … stop api video-worker admin` (if running), then
   `infrastructure/deployment/restore-postgres.sh backups/<dump> --yes`.
3. `docker compose … up -d --wait` (the `migrate` job applies anything newer than the dump), verify `/health/ready`.
4. Accounts hard-deleted after the backup was taken reappear in the restored data; re-apply deletions per your
   data-protection obligations.

## Monitoring

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml --profile monitoring up -d --wait
ssh -L 3030:127.0.0.1:3030 -L 9090:127.0.0.1:9090 server      # Grafana: http://localhost:3030, Prometheus: :9090
```

- The API exposes **`GET /metrics`** (Prometheus text) when `METRICS_ENABLED=true`; the compose file enables it and Caddy
  answers 404 for it on the public host. Prometheus scrapes `api:3000/metrics` with `METRICS_TOKEN` as bearer token.
  Without a token you can allow scrapers by address: `METRICS_ALLOWED_IPS=10.0.0.0/8` (a request is accepted when it
  carries the token **or** comes from an allowed address).
- Series: HTTP duration histogram/counters, BullMQ queue depth by state (`nova_queue_jobs`), WebSocket connections and
  Node.js process metrics, all prefixed `nova_`. Counters are per process; with several replicas use DNS service
  discovery in `prometheus.yml`.
- `infrastructure/monitoring/prometheus/alerts.yml`: API down, 5xx rate, p95 latency, event-loop lag, memory, failed jobs,
  video-queue backlog, stalled worker, mail backlog, missing queue metrics, WebSocket connection drop.
- `infrastructure/monitoring/grafana/dashboards/nova-overview.json` is provisioned automatically (health, request
  rate/errors, latency quantiles, queue depth/failures, WebSockets, memory, CPU).
- Add Alertmanager (not bundled) to route alerts to e-mail/Slack/PagerDuty; add an external uptime probe on
  `https://<api>/health/ready`.
- Logs: [`infrastructure/monitoring/LOG_SHIPPING.md`](../infrastructure/monitoring/LOG_SHIPPING.md).

## Object storage and CDN

Examples (replace the `REPLACE_*` values and your origins): lifecycle (abort multipart uploads, expire non-current
versions), CORS for direct uploads and playback, IAM policy for the application user and a bucket policy for
CloudFront with Origin Access Control — in
[`infrastructure/deployment/object-storage`](../infrastructure/deployment/object-storage). `CDN.md` explains the
public/private prefix model, HLS caching headers and why protected HLS needs CDN signed cookies (S3 presigned URLs cannot
sign a prefix).

## Security checklist

The authoritative, complete list is [`docs/security/PRODUCTION_CHECKLIST.md`](security/PRODUCTION_CHECKLIST.md). Key
additions of the security workstream for this stack:

- [ ] `DATA_ENCRYPTION_KEYS`, `DATA_BLIND_INDEX_KEY` generated (`openssl rand -base64 32` / `48`) and backed up separately;
      the API refuses to start without them.
- [ ] `MALWARE_SCAN_PROVIDER=clamav`: the `clamav` service is healthy (first start downloads signatures; allow a few minutes,
      uploads answer `503` until the daemon is ready — they fail closed).
- [ ] `APP_DB_USER`/`APP_DB_PASSWORD` set so the API runs as the least-privilege role (`create-app-role.sh` for an existing
      database).
- [ ] Every staff account enrolled MFA (`/account/security` in the admin dashboard) **before** go-live: with
      `STAFF_REQUIRE_MFA` on (default in production) `/admin` routes answer `403 MFA_ENROLLMENT_REQUIRED` until then.
- [ ] Prometheus rules (including `nova-security`) validated with `promtool` and routed to a staffed channel.

- [ ] All placeholders replaced; `.env.production` mode 600 and not in version control.
- [ ] Firewall allows only 22 (restricted), 80, 443; PostgreSQL/Redis ports are not published (verify with
      `docker compose … ps` and `ss -ltnp`).
- [ ] `SWAGGER_ENABLED=false`; `/metrics` and `/api/v1/internal*` return 404 on the public host.
- [ ] `CORS_ORIGINS` lists only your origins; Admin reachable only over HTTPS (`ADMIN_COOKIE_SECURE` defaults to true).
- [ ] Optionally restrict the admin host to a VPN range (commented block in the `Caddyfile`).
- [ ] Backups copied off-host and a restore drill passed within the last month.
- [ ] Image tags pinned (digests preferred); Dependabot PRs reviewed; GitHub secret scanning and CodeQL enabled.
- [ ] Rate limiting: API limits are on by default (`THROTTLE_*`); add an edge limit (WAF/Cloudflare or Caddy
      `rate_limit` module, see the Caddyfile) for volumetric abuse.

## Scaling beyond one host

- **API**: stateless; run N replicas behind the proxy (compose: `docker compose up -d --scale api=3` needs the replicas
  listed in the Caddy `reverse_proxy` and `lb_policy cookie` for sticky sessions, because Socket.IO may fall back to
  long-polling). Only **one** deployment unit may run the repeatable maintenance jobs effectively — they are idempotent and
  lock per user, so duplicates are safe; set `MAINTENANCE_ENABLED=false` on extra replicas to save work.
- **Worker**: scale horizontally; each process takes `WORKER_CONCURRENCY` jobs. Give it CPU, not memory.
- **PostgreSQL**: move to a managed instance (set `DATABASE_URL` directly and drop the `postgres` service); the first
  migration runs `CREATE EXTENSION pg_trgm, unaccent`, so the migration user needs the privilege (or create them beforehand).
- **Redis**: managed Redis with persistence; set `maxmemory-policy noeviction` (BullMQ requirement).
- **Kubernetes**: not provided; the images are twelve-factor (env config, stdout logs, health endpoints:
  API `/health/ready`, worker `:3100/health`, admin `/login`).
