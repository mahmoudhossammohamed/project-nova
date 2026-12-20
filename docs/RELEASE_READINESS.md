# Release readiness

Honest state of PROJECT_NOVA at audit time (2026-12-20). Evidence and findings are in
[`FINAL_TECHNICAL_AUDIT.md`](FINAL_TECHNICAL_AUDIT.md). **No native Android or iOS build, device run, or store submission
was performed**; nothing below claims otherwise.

## 1. Fully implemented and tested

Each item is covered by automated tests that were executed against real PostgreSQL/Redis (API), real FFmpeg (worker) or
the Flutter test runner (mobile), unless noted.

| Area                                     | What works                                                                                                                                                                        | Evidence                                                                                                                                             |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth                                     | Register, login, refresh rotation with reuse detection, logout, e-mail verification, password reset/change, e-mail change, sessions, account deletion with grace period and purge | API e2e `auth`, `users`, `account-purge`, `security`; mobile smoke (register → session → refresh → logout → deletion) on a live API                  |
| Authorisation & security hardening       | Default-authenticated routes, route inventory snapshot, JWT aud/iss, throttling presets, helmet, CORS allow-list, validation whitelist, IDOR matrix, signed storage tokens        | `security`, `route-inventory`, `admin-permissions`, `visibility` e2e; live probes (audit)                                                            |
| Video upload and FFmpeg HLS pipeline     | Direct signed upload, status/progress, retry/new upload URL, worker ladder + MP4 + thumbnail, callbacks, reprocess, failure classification                                        | Worker suite (107 tests, real FFmpeg); live smoke: upload → READY with HLS/MP4/thumbnail; mobile creator-journey smoke                               |
| Feed, discovery, search                  | For You / Following / Latest, ranking, categories, hashtags, trending, search, suggested users                                                                                    | API e2e `feed`, `search`, `social`, `query-count`; mobile smoke breadth test                                                                         |
| Social graph and interactions            | Likes, comments/replies, saves, follow/unfollow, blocks, reports, private accounts and follow requests, privacy visibility rules                                                  | API e2e `social`, `comments`, `visibility`, `moderation`                                                                                             |
| Profiles and projects                    | Profile editing, avatar/cover uploads, projects/portfolio links                                                                                                                   | API e2e `users`, `projects`, `uploads`                                                                                                               |
| Media serving (local adapter)            | Range requests, private prefixes, signed tokens, playlists keep tokens, non-public video playback needs a token (fixed in this audit)                                             | `uploads` e2e (17 tests), live check                                                                                                                 |
| Chat                                     | Socket.IO realtime: receipts, typing, presence, unread counts, delete, reply, search, membership checks                                                                           | API e2e `messaging`; mobile realtime tests with fake socket; mobile smoke chat step                                                                  |
| Notifications (in-app)                   | Producers, preferences, block suppression, unread counts, realtime delivery                                                                                                       | API e2e `notifications`                                                                                                                              |
| Stories                                  | Create/process/view/delete, visibility                                                                                                                                            | API e2e `stories`; worker `processStory` tests                                                                                                       |
| Moderation, appeals, verification, audit | Cases, rules (safe regex), actions, appeals, verification requests, audit log, enforcement rules                                                                                  | API e2e `moderation`, `verification`, `admin-*`; live admin flow report → removal → suspension → appeal                                              |
| Admin dashboard                          | Login, users, content, categories, hashtags, moderation, appeals, verification, analytics, audit, settings                                                                        | 208 unit tests; production build; all pages fetched with a real SUPER_ADMIN session against a live API (22/22 OK after fix); `verify:admin-contract` |
| Contracts                                | OpenAPI snapshot, admin zod schemas and mobile DTOs agree with real responses                                                                                                     | `openapi:check`, `verify:admin-contract`, mobile smoke                                                                                               |
| Mobile app logic and UI                  | 5-tab shell, full-screen feed with controller lifecycle, create/trim metadata/cover/drafts/progress/retry, settings, i18n (EN/AR, RTL), accessibility checks                      | `flutter analyze` clean; `flutter test`: 406 passed, 3 skipped (the skipped smoke tests pass against a live API)                                     |
| Static quality                           | Format, lint, types, migrations from scratch, env docs, secrets scan, compose config, production `npm audit`                                                                      | `scripts/check-all.sh` (see audit; only `docs/PROJECT_STATUS.md` formatting is outstanding and lead-owned)                                           |

## 2. Implemented but requires external configuration

| Capability                                       | What is needed                                                                                                                                                                                                                             | Where documented                                                               |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Push notifications (server)                      | Firebase service account (`FCM_SERVICE_ACCOUNT_JSON`/`_PATH`); `FcmPushProvider` is unit-tested with mocks only                                                                                                                            | `docs/development/PUSH_NOTIFICATIONS.md`, `docs/architecture/NOTIFICATIONS.md` |
| E-mail (verification, reset, moderation notices) | `MAIL_PROVIDER=smtp` plus `SMTP_*`/`MAIL_FROM`; default is a console/outbox adapter                                                                                                                                                        | `docs/ENVIRONMENT_SETUP.md`                                                    |
| Object storage / CDN                             | `STORAGE_PROVIDER=s3`, `S3_*`, `CDN_BASE_URL`; the S3 driver is tested against a mocked client (`npm run test:s3` for MinIO was not run). Restricted-video enforcement on S3 needs CDN signed cookies or API-proxied playback (audit F-06) | `docs/architecture/VIDEO_PIPELINE.md`, `docs/DEPLOYMENT.md`                    |
| Domains, TLS, reverse proxy                      | API/admin domains, `TRUST_PROXY=<hops>`, `CORS_ORIGINS`, `API_PUBLIC_URL`, `APP_PUBLIC_URL`, `ADMIN_*`; production configs refuse placeholders                                                                                             | `docs/DEPLOYMENT.md`                                                           |
| Production secrets                               | `JWT_ACCESS_SECRET`, `INTERNAL_API_TOKEN`, `MEDIA_SIGNING_SECRET`, `ADMIN_SESSION_SECRET`, `SEED_ADMIN_PASSWORD`, DB/Redis credentials (≥ 32 chars, non-placeholder)                                                                       | `.env.production.example`, `docs/DEPLOYMENT.md`                                |
| Deep links / App Links / Universal Links         | Real host, `ANDROID_APP_ID`, `ANDROID_SHA256_CERT_FINGERPRINTS`, `IOS_TEAM_ID`, `IOS_BUNDLE_ID` so the API serves valid association files                                                                                                  | `docs/STORE_RELEASE.md`                                                        |
| Moderation providers                             | Advisory provider interface exists; automatic screening uses rules by default. A third-party provider (image/video/text) needs credentials and an adapter                                                                                  | `docs/architecture/MODERATION.md`, `docs/decisions/0006-…`                     |
| Monitoring                                       | `METRICS_ENABLED`, `METRICS_TOKEN`/IP allow-list, Prometheus/Grafana assets in `infrastructure/monitoring`                                                                                                                                 | `docs/ARCHITECTURE.md`                                                         |
| Store metadata and links                         | `PRIVACY_POLICY_URL`, `TERMS_OF_SERVICE_URL`, `ANDROID_STORE_URL`, `IOS_STORE_URL`                                                                                                                                                         | `docs/STORE_RELEASE.md`                                                        |

## 3. Partially implemented

| Item                                    | State                                                                                                                                                                                                                       |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mobile push                             | Registration plumbing, permission banner and lifecycle exist; the real FCM client (`firebase_messaging`, native setup) is not added (`NoopPushService`). In-app notifications arrive via the socket only while the app runs |
| Restricted video playback on S3/CDN     | Local adapter enforces visibility; S3 relies on unguessable ids until CDN signing or proxying is configured (F-06)                                                                                                          |
| Forced app update                       | `minAppVersion` is published by `GET /config` but the app does not gate on it                                                                                                                                               |
| Cold deep link to a video               | `/v/:id` opens the single video without neighbours                                                                                                                                                                          |
| Mobile video trim                       | Trim/cover selection is stored as metadata and applied by the worker; there is no on-device re-encode (by design), preview accuracy was not tested on a device                                                              |
| Moderation notices for restricted users | E-mail yes, in-app item no (F-10)                                                                                                                                                                                           |
| Admin verification review               | Dialog on the queue (no detail endpoint)                                                                                                                                                                                    |
| Analytics                               | Processing duration is approximated from `updatedAt − createdAt`; dashboards may lag ≤ 60 s (cache)                                                                                                                         |
| Browser-level admin testing             | Unit tests and live server-rendered smoke only; no Playwright/E2E suite                                                                                                                                                     |
| Load / performance testing              | Query-count e2e and `seed:demo` data only; no load suite                                                                                                                                                                    |

## 4. Not implemented

- Real FCM/APNs delivery verification (requires devices and credentials).
- Third-party OAuth/social login (not in the API or app).
- Collaborative-filtering / ML recommendation (feed ranking is a documented heuristic baseline).
- Browser E2E tests, mobile integration tests on devices, load tests.
- Crash reporting / analytics SDK in the mobile app beyond the in-house analytics endpoints.
- Native splash/launcher artwork final brand assets, store screenshots and listing copy.

## 5. Requires manual human approval or credentials

| Item                                                                      | Why                                                                                                                                                                                       |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google Play Console / App Store Connect accounts, app records, submission | Only the account holder can create and submit; `.github/workflows/mobile-release.yml` builds only when the signing secrets exist                                                          |
| Signing material                                                          | Android upload keystore (`ANDROID_KEYSTORE_*`), Apple certificate/profile (`IOS_*`); never in the repo. Local Android release builds without `key.properties` are **debug-signed** (F-08) |
| Final application / bundle id                                             | Replace the placeholder `com.example.nova` (Gradle, Xcode, `ANDROID_APP_ID`, `IOS_BUNDLE_ID`) before the first upload; it cannot be changed after publishing                              |
| Firebase project and APNs key                                             | `google-services.json`, `GoogleService-Info.plist`, APNs auth key                                                                                                                         |
| Legal texts                                                               | Privacy policy, terms of service, data-safety / privacy-nutrition labels, age rating, content-moderation/UGC policy statements, DMCA/contact addresses                                    |
| Brand and licence                                                         | Product name (`APP_NAME`), logo, icons, colours, store assets; the repository ships an MIT `LICENSE` and a dev-defaults decision (`docs/decisions/0007-…`) that the owner must confirm    |
| Production accounts and costs                                             | Domains/DNS, TLS certificates, S3/CDN, SMTP provider, Firebase, hosting, moderation provider contracts                                                                                    |
| Moderation staffing and policy                                            | Staff to run the admin queue, escalation and appeal policy, takedown SLAs                                                                                                                 |

## Android release readiness

- Ready: Gradle project with release signing hooks (`key.properties`, git-ignored), deep-link intent filters with
  placeholders injected from Gradle, `flutter analyze` and all Dart tests green, release workflow that fails fast without secrets.
- **Not done / unverified:** no Android SDK here, so no APK/AAB was built, installed or run; ProGuard/R8, permissions
  (`POST_NOTIFICATIONS` is deliberately absent until FCM exists), App Links `autoVerify` against a real domain and the
  adaptive icon were not exercised. The application id is a placeholder.
- Blockers before Play submission: real id, upload keystore, Play Console record, privacy policy URL, data-safety form, FCM if push is required.

## iOS release readiness

- Ready: Xcode project, URL scheme and associated-domains entitlement, Info.plist configured for the features in use.
- **Not done / unverified:** no Xcode or macOS here, so no IPA, simulator run, or archive was produced; CocoaPods/Swift
  Package resolution, capabilities (Push, Background Modes), Universal Links and App Transport Security behaviour are untested.
  The bundle id is a placeholder and `DEVELOPMENT_TEAM` is unset.
- Blockers before App Store submission: Apple Developer account, bundle id, certificates/profiles, APNs key, privacy
  nutrition labels, review notes with a demo account (UGC apps need reporting/blocking, which the product provides).

## Known limitations

- Restricted video enforcement on S3 (F-06); FCM not wired in the app (F-07); no forced-update gate (F-09).
- Admin login rate limiter is per instance; rely on the API throttler and the reverse proxy (F-12).
- 18 moderate dev-only npm advisories remain (jest/minimatch chain, F-11).
- Local `INTERNAL_API_TOKEN` defaults differ between `.env.example` and the API built-in default; use one shared `.env` (F-14).
- The GitHub Actions workflows were linted and their commands were run locally, never on GitHub.
- `docs/PROJECT_STATUS.md` has not been refreshed since Phase 0 (lead-owned).
