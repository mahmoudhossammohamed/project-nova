# @nova/admin – PROJECT_NOVA admin dashboard

Next.js 16 (App Router, React 19, TypeScript strict, Tailwind CSS v4) back-office for moderators and
administrators. It is a **server-side BFF**: the browser talks only to this Next.js server, which talks to the
NestJS API (`/api/v1/admin/*`). API tokens never reach client JavaScript.

Screens: dashboard · analytics · users · videos · comments · categories · hashtags · moderation cases ·
rules · action history · appeals · verification requests · audit log · settings.
See [`docs/development/ADMIN_DASHBOARD.md`](../../docs/development/ADMIN_DASHBOARD.md) for the screen →
endpoint map and [`docs/api/ADMIN_API_VIEWS.md`](../../docs/api/ADMIN_API_VIEWS.md) for the response shapes the
dashboard expects.

## Quick start

```bash
# from the repository root
npm install                                  # installs all workspaces (flock it on shared machines)
cp apps/admin/.env.example apps/admin/.env.local
# edit ADMIN_SESSION_SECRET (>= 32 random chars) and API_BASE_URL
npm run dev -w @nova/admin                   # http://localhost:3001
```

The API must be running (`npm run start:dev -w @nova/api`, default `http://localhost:3000`) and contain a
staff account – create the first administrator with `npm run prisma:seed -w @nova/api` (see root
`.env.example`: `SEED_ADMIN_*`). Regular users cannot sign in to the dashboard.

| Script                                   | Purpose                                                                       |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| `npm run dev -w @nova/admin`             | dev server on port 3001 (builds `@nova/shared-contracts` first if stale)      |
| `npm run build -w @nova/admin` / `start` | production build / server                                                     |
| `npm run lint`                           | ESLint (flat) + Prettier check                                                |
| `npm run typecheck`                      | `tsc --noEmit`                                                                |
| `npm test`                               | Vitest + Testing Library (jsdom; `fetch` and modules are mocked – no network) |
| `npm run format`                         | Prettier write                                                                |

Set `NEXT_OUTPUT=standalone` at build time for a self-contained Docker image
(`.next/standalone/apps/admin/server.js`, honours `PORT`/`HOSTNAME`).

## Configuration (environment)

Validated at first use by `src/lib/env.ts`; the server answers `500 Service misconfigured` (and logs the
problems, never the secret) instead of running with a bad configuration.

| Variable                     | Required | Description                                                                                                                                                                                                                             |
| ---------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_BASE_URL`               | yes      | API origin **without** `/api/v1`, e.g. `http://localhost:3000`. Server-side only.                                                                                                                                                       |
| `ADMIN_SESSION_SECRET`       | yes      | ≥ 32 chars. Derives the AES-256-GCM key (JWE `dir`) that encrypts the session cookie. In `NODE_ENV=production` placeholders (`change-me`, `dev-only`, `example`, …) and short secrets are **refused**. Rotating it signs everybody out. |
| `NEXT_PUBLIC_APP_NAME`       | no       | Product name in the UI (default `PROJECT_NOVA`).                                                                                                                                                                                        |
| `ADMIN_MEDIA_ORIGINS`        | no       | Extra origins (comma separated) for HLS segments/thumbnails (CDN/S3). The API origin is always allowed in the CSP `media-src`/`img-src`.                                                                                                |
| `ADMIN_ALLOWED_ORIGINS`      | no       | Extra public host names accepted by the CSRF origin check and Server Actions (reverse proxy with another `Host`). Needed at build time too.                                                                                             |
| `ADMIN_IDLE_TIMEOUT_MINUTES` | no       | Sliding idle expiry (default 30).                                                                                                                                                                                                       |
| `ADMIN_SESSION_MAX_HOURS`    | no       | Absolute session lifetime (default 12).                                                                                                                                                                                                 |
| `ADMIN_COOKIE_SECURE`        | no       | `false` disables the Secure/`__Host-` cookie for plain-HTTP staging. Always secure in production unless explicitly overridden.                                                                                                          |

## Architecture

```
Browser ──HTML/RSC/Server Actions──▶ Next.js server (proxy.ts, RSC, actions) ──Bearer──▶ NestJS /api/v1
         ◀── encrypted httpOnly cookie                (tokens live only inside the cookie, server-side)
```

```
src/
  proxy.ts                 request gate (Next 16 replacement of middleware): CSRF, CSP nonce, auth, idle expiry, token rotation
  app/                     routes. (app)/… = authenticated shell; login, no-access, session/{end,refresh}, api/health
  actions/                 "use server" mutations – thin wrappers over lib/actions/run-action.ts
  components/
    ui/                    design-system primitives (see below)   charts/  layout/  media/  hooks/
    users|content|moderation|verification|system/   feature components (action dialogs, forms)
  lib/
    api/                   typed API client (client.ts, refresh.ts), endpoint functions (admin-api.ts), zod schemas
    auth/                  session cookie (JWE), staff login, guards (requireSession/requirePermission)
    actions/run-action.ts  session → permission → zod → handler → revalidate → error mapping
    security/              csp, csrf, return-to sanitiser, rate limiter, cookie helpers
    table/params.ts        URL ⇄ table state (page, pageSize, q, sort, order, filters)
    nav/nav-config.ts      sidebar sections/items and the permission each needs
    validation/            zod schemas for every form/action input
  i18n/                    message catalogue (messages/en/*, ar partial), server + client helpers
```

**Data flow of a list page** – Server Component → `requirePermission()` → `parseListParams(searchParams)` →
`getAdminApi()` (attaches token, refreshes transparently) → `toApiQuery()` → typed `AdminPage<T>` →
`DataTable`. Filters, sort and pagination live in the URL, so pages are linkable and back/forward work.

**Mutations** – a client component calls a Server Action through `useServerAction`; the action runs
`runAction` (session, permission, zod, API call, `revalidatePath`) and returns a serialisable
`ActionResult` (`{ ok: true, data } | { ok: false, error: { code, message, fieldErrors?, requestId? } }`). The UI
shows a toast on success, inline field errors / a dialog error on failure, and redirects to the login page on
`SESSION_EXPIRED`.

## Security model

- **BFF + encrypted session.** Login (`src/actions/auth.ts`) posts `identifier`/`password` to
  `POST /auth/login`. Only `MODERATOR`, `ADMIN`, `SUPER_ADMIN` with status `ACTIVE` get a session; everybody
  else receives the same generic "credentials not valid" message (no role leak) and the just-issued API session
  is revoked. Access + refresh tokens and the minimal user view live in a **JWE (A256GCM) cookie**:
  `httpOnly`, `SameSite=Lax`, `Path=/`, `Secure` + `__Host-` prefix in production.
- **Token handling.** `lib/api/client.ts` attaches the bearer token and forwards `Accept-Language` and
  `x-request-id`. A 401 triggers a **single-flight refresh** (refresh tokens rotate; concurrent requests share
  one refresh and a short grace window reuses the result). Refresh failure ⇒ cookie dropped, redirect to login.
  `proxy.ts` rotates tokens proactively (it can write cookies; Server Components cannot) and
  `/session/refresh` is the fallback.
- **Route protection in depth.** `proxy.ts` redirects unauthenticated navigations (401 for mutations), enforces
  idle/absolute expiry and tamper detection; every page and action re-checks with
  `requireSession` / `requirePermission`; `hasPermission(role, Permission.X)` (from `@nova/shared-contracts`)
  hides nav items and buttons – **UI hints only, the API is the authority**. A clear `/no-access` page is shown
  when a role lacks the page permission.
- **CSRF.** All mutating requests (Server Actions are POSTs) must be same-origin (`Origin`/`Host`,
  `Sec-Fetch-Site`, optional allow-list); `SameSite=Lax` on top. Return targets (`?returnTo=`) are sanitised to
  same-site paths.
- **Headers.** Static headers in `next.config.ts` (`X-Frame-Options: DENY`, `nosniff`, referrer policy,
  permissions policy, COOP/CORP, HSTS in production). The **CSP is nonce-based and set per request in
  `src/proxy.ts`** (not in `next.config`, because a nonce changes on every request): no `unsafe-eval` in
  production, `frame-ancestors 'none'`, `object-src 'none'`, `connect-src`/`media-src`/`img-src` limited to
  self + the API/media origins (the browser itself never calls the API; hls.js fetches signed segments). All pages are therefore dynamically rendered.
- **Input & output.** Every form/action input is validated with zod before the API is called; API error
  envelopes (`code`, `details`, `requestId`) are mapped to safe messages. Rule patterns are checked as regex and
  rejected when they look catastrophic. No `dangerouslySetInnerHTML` anywhere (`JsonViewer` renders text and
  redacts secret-looking keys). External links accept `http(s)` only.
- **Logging.** Only error codes, status and request ids are logged; never tokens, cookies, passwords or bodies.
- **Brute force.** A per-instance sliding-window limiter fronts the API's own login throttling.

## Adding a page

1. **Route:** create `src/app/(app)/<area>/<page>/page.tsx`. Start with
   `const session = await requirePermission(Permission.X)` (redirects to login / `/no-access`).
2. **Nav:** add an item to `src/lib/nav/nav-config.ts` (`permissions: [Permission.X]`, an icon, a message key).
3. **Strings:** add keys under `src/i18n/messages/en/*.ts` (Arabic optional – missing keys fall back to English)
   and use `getTranslator()` (server) / `useT()` (client). Never hard-code UI text.
4. **Data:** add the endpoint function to `src/lib/api/admin-api.ts` and its zod schema to
   `src/lib/api/schemas.ts`; document the shape in `docs/api/ADMIN_API_VIEWS.md`.
5. **List pages:** declare a `SPEC` (`filters`, `sorts`, defaults), `parseListParams`, `toApiQuery`, render
   `FilterBar` + `<Suspense key={…}>` around an async table using `DataTable`. Add `loading.tsx`-style skeletons.
6. **Mutations:** add a zod schema in `src/lib/validation/schemas.ts`, a Server Action in `src/actions/*` using
   `runAction({ permission, schema, input, handler })`, and call it from a client component with
   `useServerAction` + `ConfirmDialog` (use `reason={{ required: true }}` where the contract needs a reason).
7. **Tests:** colocate `*.test.ts(x)`; mock `@/actions/...` and `next/navigation` (see `src/test/`).

## UI kit (`src/components/ui`, `components/charts`)

`DataTable` (server-driven columns, sortable headers, pagination, row actions, loading/empty/error) ·
`FilterBar` / `SearchInput` (debounced, URL-synced) · `StatCard` · `LineChartCard` / `BarChartCard` (recharts
with an accessible summary and a "view as table" fallback) · `RetentionHeatTable` · `ConfirmDialog` (optional
or required reason, server error display) · `Dialog` (focus trap, Escape, scroll lock) · `Badge`/`StatusPill` ·
`PageHeader` · `Tabs` · `FormField` family (`TextField`, `TextAreaField`, `SelectField`, `CheckboxField`) ·
`Toast` · `Skeleton` · `EmptyState` · `ErrorState` (retry, request id) · `HlsPlayer` (hls.js, native HLS
fallback, MP4 fallback) · `JsonViewer`.

Theme: light/dark/system via `data-theme` + CSS variables (Tailwind v4 `@theme`), no flash on load. Layout uses
logical CSS properties so `dir="rtl"` works; the language switch (English/Arabic shell strings) is stored in a
cookie.

## Testing

`npm test` runs ~200 unit/component tests covering: session cookie encrypt/decrypt/tamper/expiry, staff gate,
API client (token attach, error envelope mapping, 401→refresh→retry, single-flight refresh, refresh failure
→ sign-out), proxy (redirects, CSRF, idle expiry, CSP nonce), nav/permission filtering, URL ⇄ table state,
`DataTable`, `ConfirmDialog`, charts, `HlsPlayer`, category/rule/user-action forms and the login flow.
No browser is needed.
