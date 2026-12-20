# 0007 – Development defaults and licence placeholder

**Decision.**

- `docker compose up` starts Postgres, Redis and Mailpit; media uses the `local` storage provider on a shared volume by default. An S3-compatible store (SeaweedFS – MinIO's public images were discontinued) is available through `--profile s3` and `STORAGE_PROVIDER=s3`.
- Application id / bundle id are placeholders (`com.example.nova`); the product name is the configurable `APP_NAME` (codename `PROJECT_NOVA`).
- The repository is MIT-licensed as a placeholder; the owner should confirm the final licence/brand before public release.
- Development credentials in compose/.env.example are obviously dev-only and rejected by production config validation.

**Consequences.** Zero-credential local setup; production readiness requires real secrets, brand, store identifiers and a licence decision (tracked in `docs/RELEASE_READINESS.md`).
