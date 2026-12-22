# Production security checklist

Tick every line before the first production deployment and after each infrastructure change. "Enforced" = the API refuses
to start (or the control is automatic) when violated; "Operator" = a deployment responsibility the code cannot verify.

## Secrets and keys

- [ ] `JWT_ACCESS_SECRET`, `INTERNAL_API_TOKEN`, `MEDIA_SIGNING_SECRET`, `ADMIN_SESSION_SECRET`, `DATA_BLIND_INDEX_KEY` are random (≥ 32 chars), different from each other and stored in a secret manager — _Enforced_ (length, placeholders, dev defaults, internal ≠ JWT)
- [ ] `DATA_ENCRYPTION_KEYS` set (`k1:<openssl rand -base64 32>`), backed up separately from database backups — _Enforced_ (format, 32 bytes)
- [ ] Key-rotation dates calendared (JWT ≥ yearly, encryption key ≥ yearly) and the rotation procedures rehearsed (`TOKEN_LIFECYCLE.md`, `DATA_PROTECTION.md §4`) — _Operator_
- [ ] `.env.production` is mode 600, not in Git, not in images; `scripts/check-secrets.sh` passes — _Operator_ + CI

## Identity and access

- [ ] `STAFF_REQUIRE_MFA` is on (default in production) **and every staff account has enrolled MFA** (`/account/security` in the admin dashboard) with recovery codes stored offline — _Enforced_ for routes, _Operator_ for enrolment
- [ ] First `SUPER_ADMIN` created with a strong unique password (`SEED_ADMIN_*`), seed credentials removed from the environment afterwards — _Enforced_ (weak/placeholder refused)
- [ ] At least two super administrators exist (the last one cannot be demoted or delete itself) — _Operator_
- [ ] Support staff use `SUPPORT`, not `ADMIN`; role list reviewed quarterly — _Operator_
- [ ] `REGISTRATION_OPEN`/`registration.open` and `AUTH_REQUIRE_VERIFIED_EMAIL` set deliberately for launch — _Operator_
- [ ] Social login: only providers with configured client ids are enabled; Google/Apple client ids match the shipped apps — _Operator_
- [ ] Phone verification: `SMS_PROVIDER=twilio` with per-country geo-permissions and spend alerts at the provider, or left empty to disable — _Enforced_ (`console` refused), _Operator_ (provider settings)

## Network and transport

- [ ] DNS points at the host; Caddy obtains certificates; HSTS preload header active; TLS ≥ 1.2 — _Operator_
- [ ] Only Caddy publishes ports (80/443); PostgreSQL, Redis, ClamAV, API, worker, admin are on private networks — compose
- [ ] `TRUST_PROXY=1` (exactly the number of proxies in front of the API) so rate limits see real client IPs — _Operator_
- [ ] `CORS_ORIGINS` lists only the admin/web origins (no `*`) — _Enforced_
- [ ] `/metrics` reachable only with `METRICS_TOKEN` from the monitoring network; `/api/v1/internal*` not exposed by the proxy — compose/Caddy
- [ ] `SWAGGER_ENABLED=false` — compose default
- [ ] WAF / CDN / volumetric DDoS protection in front of the origin (provider-specific) — _Operator_
- [ ] Mobile release builds use an `https://` `API_BASE_URL`; certificate pinning decision recorded — _Operator_

## Data protection

- [ ] Disk/volume and bucket encryption enabled for PostgreSQL, object storage and backups — _Operator_
- [ ] Runtime database role (`APP_DB_USER`) in use; the owner role only runs migrations — compose + `create-app-role.sh`
- [ ] Redis password set; Redis not reachable from outside the data network — compose
- [ ] Daily `backup-postgres.sh`, off-host encrypted copy, **monthly restore drill passed** — _Operator_
- [ ] `AUDIT_LOG_RETENTION_DAYS`, `VERIFICATION_EVIDENCE_RETENTION_DAYS`, `ACCOUNT_DELETION_GRACE_DAYS` match the published privacy policy — _Operator_
- [ ] Privacy policy, terms, DPAs with SMTP/SMS/storage providers published (`PRIVACY_POLICY_URL`, `TERMS_OF_SERVICE_URL`) — _Operator_

## Uploads and media

- [ ] `MALWARE_SCAN_PROVIDER=clamav`, the `clamav` service healthy and signatures current (freshclam logs) — _Enforced_ (explicit choice required)
- [ ] Object storage buckets are private (public keys served only through the CDN/API); `chat/`, `verification/`, `videos/*/source.*` never public — _Operator_
- [ ] Upload limits (`UPLOAD_MAX_*`) and proxy body limit (`API_MAX_BODY`) reviewed — compose

## Monitoring and response

- [ ] Prometheus alert rules loaded (`promtool check rules`), alerts routed to a staffed channel — _Operator_
- [ ] Logs shipped off-host and retained ≥ 90 days (`infrastructure/monitoring/LOG_SHIPPING.md`) — _Operator_
- [ ] Security events visible: `nova_security_events_total` in the dashboard; `audit:read` holders known — _Operator_
- [ ] Incident-response contacts and the `SECURITY_CONTACT` / security.txt published; runbook rehearsed once (`INCIDENT_RESPONSE.md`) — _Operator_

## Supply chain and release

- [ ] CI green on the release commit: lint, unit, e2e, `npm audit --omit=dev` (high), secret scan, CodeQL, dependency review — CI
- [ ] Weekly `security` workflow (Trivy, audit) reviewed; no unresolved HIGH/CRITICAL findings — CI + _Operator_
- [ ] Images pinned to a released version or digest, never `latest` — compose
- [ ] Store signing keys / FCM credentials in the CI secret store — _Operator_
