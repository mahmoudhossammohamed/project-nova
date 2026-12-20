# Admin dashboard – developer guide

`apps/admin` (`@nova/admin`) is the staff back-office for PROJECT_NOVA. Setup, environment variables, the
security model and "how to add a page" live in [`apps/admin/README.md`](../../apps/admin/README.md); the
response shapes the dashboard expects from the API are in [`docs/api/ADMIN_API_VIEWS.md`](../api/ADMIN_API_VIEWS.md).
This guide explains how the pieces fit together and records which API endpoint each screen calls, so the
backend can verify coverage.

## 1. Runtime topology

```
browser ──▶ apps/admin (Next.js, :3001) ──▶ services/api (NestJS, :3000) /api/v1/{auth,admin}/*
              │  proxy.ts · RSC · Server Actions          │
              └─ encrypted httpOnly session cookie        └─ PostgreSQL · Redis · object storage
```

- The dashboard is the **only** client of `/api/v1/admin/*` for staff UIs; it needs `API_BASE_URL` and
  `ADMIN_SESSION_SECRET`. No CORS configuration is required for it (all API calls are server-to-server).
- Authentication reuses the public `POST /auth/login`, `/auth/refresh`, `/auth/logout` and `GET /me`;
  the dashboard additionally refuses any account that is not `MODERATOR`/`ADMIN`/`SUPER_ADMIN` and `ACTIVE`.
- Role → permission mapping is **not** duplicated: it uses `ROLE_PERMISSIONS`/`hasPermission` from
  `@nova/shared-contracts`, so a change to the permission matrix (§7 of the contract) applies to the UI
  automatically after rebuilding the contracts package (`npm run ensure:contracts` does this when stale).

## 2. Screens → API endpoints

All paths are relative to `/api/v1`. "Perm" is the permission required to open the page (`requirePermission`);
buttons are gated individually (UI hint – the API enforces).

| Screen (route)                                       | Perm                  | Reads                                                                                                                                                         | Writes                                                                                                                    |
| ---------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Login `/login`                                       | –                     | `POST /auth/login`, `POST /auth/logout` (revoke when rejected)                                                                                                | –                                                                                                                         |
| Session maintenance (`proxy.ts`, `/session/refresh`) | –                     | `POST /auth/refresh`, `GET /me`                                                                                                                               | –                                                                                                                         |
| Dashboard `/`                                        | `analytics:read`      | `GET /admin/dashboard/overview`; `GET /admin/analytics/growth`, `/content`, `/moderation`, `/processing`                                                      | –                                                                                                                         |
| Analytics `/analytics`                               | `analytics:read`      | `GET /admin/analytics/growth` (`from,to,interval`), `/content`, `/retention`, `/moderation`, `/storage`, `/processing`                                        | –                                                                                                                         |
| Users `/users`                                       | `users:read`          | `GET /admin/users` (`q,status,role,verified,sort,order,page,pageSize`)                                                                                        | –                                                                                                                         |
| User detail `/users/:id`                             | `users:read`          | `GET /admin/users/:id`, `GET /admin/users/:id/activity`                                                                                                       | `POST /admin/users/:id/suspend` · `/ban` · `/restore` · `/verify` · `/revoke-verification`; `PATCH /admin/users/:id/role` |
| Videos `/content/videos`                             | `content:read`        | `GET /admin/videos` (`q,moderationStatus,processingStatus,categoryId,authorId,sort`); `GET /admin/categories` (filter options, only with `categories:manage`) | –                                                                                                                         |
| Video detail `/content/videos/:id`                   | `content:read`        | `GET /admin/videos/:id` (signed HLS/MP4/thumbnail URLs)                                                                                                       | `POST /admin/videos/:id/remove` · `/restore` · `/reprocess` (`content:remove`)                                            |
| Comments `/content/comments`                         | `content:read`        | `GET /admin/comments` (`q,moderationStatus,sort`)                                                                                                             | `POST /admin/comments/:id/remove` · `/restore` (`content:remove`)                                                         |
| Categories `/content/categories`                     | `categories:manage`   | `GET /admin/categories`                                                                                                                                       | `POST /admin/categories`; `PATCH`/`DELETE /admin/categories/:id`                                                          |
| Hashtags `/content/hashtags`                         | `content:read`        | `GET /admin/hashtags` (`q,isBlocked,sort`)                                                                                                                    | `PATCH /admin/hashtags/:id` `{ isBlocked }` (`categories:manage`)                                                         |
| Cases `/moderation/cases`                            | `moderation:review`   | `GET /admin/moderation/cases` (`status,targetType,assigneeId,priority,sort`)                                                                                  | –                                                                                                                         |
| Case detail `/moderation/cases/:id`                  | `moderation:review`   | `GET /admin/moderation/cases/:id`                                                                                                                             | `POST …/assign` · `…/notes` · `…/resolve`                                                                                 |
| Rules `/moderation/rules`                            | `moderation:rules`    | `GET /admin/moderation/rules` (`type,action,isActive,sort`)                                                                                                   | `POST /admin/moderation/rules`; `PATCH`/`DELETE …/rules/:id` (also the active toggle)                                     |
| Action history `/moderation/actions`                 | `moderation:review`   | `GET /admin/moderation/actions` (`action`)                                                                                                                    | –                                                                                                                         |
| Appeals `/moderation/appeals`                        | `moderation:review`   | `GET /admin/moderation/appeals` (`status`)                                                                                                                    | `POST /admin/moderation/appeals/:id/resolve`                                                                              |
| Verification `/verification`                         | `verification:review` | `GET /admin/verification-requests` (`status`)                                                                                                                 | `POST /admin/verification-requests/:id/approve` · `/reject`                                                               |
| Audit log `/audit-log`                               | `audit:read`          | `GET /admin/audit-logs` (`actorId,action,entityType,from,to`)                                                                                                 | –                                                                                                                         |
| Settings `/settings`                                 | `settings:read`       | `GET /admin/settings`                                                                                                                                         | `PUT /admin/settings/:key` `{ value }` (`settings:write`, SUPER_ADMIN)                                                    |

`GET /admin/verification-requests/:id` does not exist in the contract; the verification queue carries the
submitted info (see ADMIN_API_VIEWS.md). Every other §3.13 endpoint is used by a screen above.

## 3. Request pipeline

1. **`src/proxy.ts`** – generates the request id + CSP nonce; rejects cross-origin mutations (403) and
   unauthenticated mutations (401); redirects unauthenticated navigations to `/login?returnTo=…`; decrypts the
   session cookie, applies idle/absolute expiry, refreshes tokens when < 60 s remain, slides the idle timer.
2. **Server Component / Server Action** – `requireSession()`/`requirePermission()` re-validate the cookie and
   role; the data layer (`getAdminApi()`) builds an `ApiClient` bound to the cookie store.
3. **`ApiClient`** – bearer token, `Accept-Language`, `x-request-id`; maps error envelopes to `ApiError`
   (`code`, `status`, `details`, `requestId`); `401 → refresh → retry once`; surfaces `SessionExpiredError`
   when refresh is impossible. Responses are parsed with zod (`lib/api/schemas.ts`).
4. **Presentation** – list pages stream inside `<Suspense>` with skeletons; failures render `ErrorState`
   with a retry button and the request id (useful when correlating with API logs).

### Error handling cheat-sheet

| API outcome                                              | Dashboard behaviour                                                |
| -------------------------------------------------------- | ------------------------------------------------------------------ |
| `401` after refresh / `SESSION_EXPIRED`                  | cookie cleared → `/login?reason=expired`                           |
| role lacks the page permission                           | `/no-access` (checked before any API call)                         |
| `403` / `FORBIDDEN` from the API                         | `ErrorState` on pages; inline error + toast for actions            |
| `404` / `NOT_FOUND`                                      | Next `notFound()` page for detail routes                           |
| `VALIDATION_FAILED` with `details: [{ field, message }]` | field errors mapped onto the form fields                           |
| `409` / `CONFLICT` (duplicate slug…)                     | error shown on the dialog/field, dialog stays open                 |
| `429`                                                    | "Too many attempts" (login) / retry hint with `Retry-After`        |
| `5xx`, network, malformed body                           | `ErrorState` "service unavailable" with retry; session is **kept** |

## 4. Working on the dashboard

```bash
npm run dev -w @nova/admin          # http://localhost:3001
npm run lint -w @nova/admin && npm run typecheck -w @nova/admin && npm test -w @nova/admin
npm run build -w @nova/admin        # production build must stay green
```

- **Tests** use Vitest + Testing Library with mocked `fetch`/modules (`src/test/*` has factories, a
  `next/navigation` mock and `renderWithProviders(ui, { role })`). Node-only modules start with
  `// @vitest-environment node`. There are no browser/e2e tests – after backend integration, a manual pass
  through the table above is the acceptance check.
- **Adding a setting** → `src/lib/settings/definitions.ts` (key, type, bounds, i18n keys).
- **Adding an enum value** (e.g. a new `ModerationActionType`) → `src/lib/api/enums.ts` (responses are parsed
  strictly, so a value the dashboard does not know shows the "unexpected response" error state) and the labels in
  `src/i18n/messages/en/enums.ts` (a missing label falls back to the raw value).
- **Translations** → `src/i18n/messages/ar/index.ts` is a partial catalogue (shell, auth, shared strings);
  untranslated keys fall back to English. Use logical CSS properties (`ms-*`, `ps-*`, `text-start`) so RTL works.
- **CSP caveat** – `style-src` allows `'unsafe-inline'` (React style props, recharts); scripts are
  nonce + `strict-dynamic` only. If a new third-party origin is needed for media, add it to
  `ADMIN_MEDIA_ORIGINS` rather than loosening the policy.

## 5. Known limitations

- Verification requests have no detail endpoint, so review is a dialog on the queue.
- The "assigned to me" case filter sends `assigneeId=<signed-in user id>`.
- The video category filter is populated only for roles that can list categories (`categories:manage`);
  moderators filter by author id instead.
- Charts are rendered client-side (recharts); every chart has a data-table/summary fallback for assistive tech.
- The login rate limiter is per server instance; the API's own throttling is the global control.
