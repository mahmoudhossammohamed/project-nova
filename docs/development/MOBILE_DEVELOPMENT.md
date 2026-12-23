# Mobile development guide (Flutter)

Scope: `apps/mobile` – the Android/iOS client. Quick start, commands and the component index live in
[`apps/mobile/README.md`](../../apps/mobile/README.md); this guide explains **how the app is built and how to
extend it**. The API it consumes is specified in [`docs/api/API_CONTRACT.md`](../api/API_CONTRACT.md) (view models §2,
auth §3.1, `/me` §3.2, conventions §1) – the client follows it literally and has no mock backend.

Toolchain: Flutter 3.50 / Dart 3.14. Linux CI/dev boxes can run analysis, tests and `flutter build bundle
--target-platform=linux-x64` without an Android SDK/Xcode; **native `apk`/`ipa` builds were not possible where this
foundation was written** and belong to the store-prep task.

## 1. Architecture

Clean Architecture, **feature-first**:

```
lib/
  app/        composition root (bootstrap, NovaApp, router, shell)      ← may import everything
  core/       feature-agnostic services and UI                           ← must not import features/
  features/   one folder per feature: data/ · domain/ · presentation/    ← may import core/ and shared/
  shared/     contract view models used by several features
```

| Layer          | Contains                                                                                 | Depends on                  |
| -------------- | ---------------------------------------------------------------------------------------- | --------------------------- |
| `presentation` | screens, widgets, Riverpod controllers (`Notifier`/`AsyncNotifier`)                      | domain, core                |
| `domain`       | entities/value objects, **repository interfaces**, use cases (only where they add logic) | pure Dart (+ shared models) |
| `data`         | remote data sources (call `ApiClient`), DTO parsing, repository implementations          | domain, core/network        |

Rules:

- Widgets never call `ApiClient` – they watch a controller that uses a repository.
- Errors travel as `AppFailure` (never raw `DioException`); the API client maps everything.
- Providers are hand-written (`Provider`, `NotifierProvider`, `AsyncNotifierProvider`); no `riverpod_generator`.
  `flutter_riverpod` is pinned to **2.6.x** (3.x is not compatible with the pinned SDK yet; mind the API:
  there is no `ref.mounted`).
- DTOs and entities with JSON are `@freezed` + `@JsonSerializable` (**Freezed 3**: `abstract class X with _$X`).
- One public type per file where practical; every public member has a dartdoc (`public_member_api_docs` is not
  enforced, but the foundation is fully documented – keep it that way).
- **Provider-cycle rule:** `tokenManagerProvider` owns the refresh call and builds a _session-less_
  `ApiClient.withoutSession(...)` (no bearer/refresh interceptors). Never make `tokenManagerProvider` (or
  anything it reads) depend on `apiClientProvider` – it creates a cycle that Riverpod only reports in debug builds.

### Generated code

`*.g.dart`, `*.freezed.dart` and `lib/core/l10n/generated/` are git-ignored. Produce them with
`tool/bootstrap.sh` (`pub get` → `gen-l10n` → `build_runner build`). Use `tool/bootstrap.sh --watch` while editing
annotated classes. CI runs the script before format/analyze/test; analysis excludes generated files. The reason for
not committing them: no noisy diffs/merge conflicts; the cost is one documented command on a fresh checkout.

## 2. Bootstrapping and app shell

- `lib/main.dart` → `bootstrap({crashReporter, overrides})` (`app/bootstrap.dart`): initialises bindings and
  preferences, installs `FlutterError.onError` / `PlatformDispatcher.onError` / a `runZonedGuarded` zone that forward
  to the pluggable `CrashReporter` (default `NoopCrashReporter`; pass a real implementation as
  `bootstrap(crashReporter: …)` from `main.dart`), registers the font licences, then runs `NovaApp` inside a
  `ProviderScope`. Tests build the same tree with `overrides`.
- `NovaApp` wires theme (light/dark + persisted `ThemeMode`), locale (system/en/ar, persisted), the `GoRouter`, and
  the font family chosen by locale.
- On launch the session is restored from secure storage (`AuthController.build`), `GET /config` is loaded in
  parallel (`runtimeConfigProvider`; failure ⇒ safe defaults in `featureFlagsProvider`).
- **Instant start:** with a saved profile the app opens at once and `GET /me` runs behind it (see
  [Saved data and instant start](#saved-data-and-instant-start)).
- `AppShell` hosts the five-destination `NovaBottomBar` and the `OfflineBannerScope`; the verify-email reminder
  (`VerifyEmailBanner`) is shown on Profile and Settings.

## 3. Networking (`core/network`, `core/errors`)

- **`ApiClient`** (Dio): base URL `AppConfig.apiBaseUrl` + `/api/v1`, connect/receive timeouts, headers
  `Accept-Language` (active locale), `x-request-id` (UUID per request; the server echoes it in error envelopes, and
  `ErrorState` shows the id as "support reference"). Methods: `get/post/put/patch/delete` return the decoded JSON
  (`Object?`); use `parseJson(body, X.fromJson)` / `CursorPage.fromJson` to decode. `authenticated: false` for
  public calls (login, register, config, …).
- **Auth interceptor**: adds `Authorization: Bearer`. On `401` it performs **one single-flight refresh**: the first
  failing request calls `POST /auth/refresh` (refresh tokens rotate and are single-use), concurrent 401s wait for
  that same future, then every request is retried once with the new token (`extra['nova.retried']` prevents loops;
  requests that were already sent with an older token just pick up the current one).
  - Refresh rejected (4xx) ⇒ `SessionEvent.expired` ⇒ session wiped ⇒ router redirects to login with a notice.
  - Refresh failed because of offline/timeout/5xx ⇒ session **kept**, the original call fails with that failure.
- **Error mapping** (`error_mapper.dart`): API envelope `{statusCode, code, message, details, requestId, …}` and
  transport errors → sealed `AppFailure`: `OfflineFailure`, `TimeoutFailure`, `ValidationFailure(fieldErrors)`,
  `UnauthorizedFailure`, `ForbiddenFailure` (with `ACCOUNT_SUSPENDED`/`ACCOUNT_BANNED` codes), `NotFoundFailure`,
  `ConflictFailure`, `RateLimitedFailure(retryAfter)`, `ServerFailure`, `UnknownFailure`. Codes are in
  `core/errors/api_error_codes.dart` (mirror of `packages/shared-contracts`).
- **Messages**: `failure.localizedMessage(context.l10n)`; known codes have client-side translations, so users never
  see raw English server strings except for unrecognised forbidden/conflict business rules.
- **Restricted accounts**: a `403 ACCOUNT_SUSPENDED/BANNED` deletes the saved data and triggers a `/me` refresh
  (an app still showing the saved profile is blocked at once); the router then confines the user to
  `/account-restricted` (sign out / delete account only).
- **Logging**: `AppLogger`, debug builds only; the interceptors log method, path, status, latency and request id –
  **never** headers/bodies/tokens.

### Secure storage and session

`TokenStore` (interface) → `SecureTokenStore` (`flutter_secure_storage`, Keychain/EncryptedSharedPreferences) and
`InMemoryTokenStore` (tests). `AuthController` (`AsyncNotifier<AuthState>`, `AuthState` = `unknown` /
`unauthenticated(reason)` / `authenticated(user, confirmed)`) restores the session, performs
login/register/logout/logout-all/delete-account, and wipes tokens + saved data on every sign-out path. `logoutAll`
talks to the server first and keeps the local session if that fails; single-device `logout` always clears locally.
A token refresh that finishes after sign-out (or an account switch) is discarded.

### Saved data and instant start

`AccountSnapshot` (`core/storage`) keeps two JSON documents in the app's **cache directory** (private, not backed
up): the signed-in **profile** and the first **For You page**. Production store: `FileSnapshotStore`; tests:
`InMemorySnapshotStore`.

- **One account only.** Documents are tagged with the account id (the access token's `sub`); another account's data
  is deleted on open, writes for an account that isn't open are dropped, and everything is deleted on sign-out,
  account switch, session expiry, account deletion, suspension and ban. Suspended/banned/closing profiles are never
  saved.
- **Never saved:** tokens, and signed media links (`isSignedMediaUrl`, shared with the image cache). A private video
  is saved without links and fetched again (`GET /videos/:id`) when shown.
- **Instant start:** a saved profile gives `authenticated(confirmed: false)` immediately; `GET /me` then confirms
  it (retried after 2, 5, 15, 30, then every 60 s, and when the network returns). Revoked ⇒ sign out; suspended/banned
  ⇒ restricted screen. Settings sync and push registration wait for the confirmed session. Edit profile sends only
  the changed fields, so a saved copy never overwrites newer server data.
- **Instant feed:** a saved page younger than 24 h is shown at once, then revalidated (`PagedPhase.revalidating`);
  everything up to the video being watched stays in place and the new page follows. A failed player fetches the
  video again for fresh links. Blocking a user or "not interested" drops the saved page.
- **Timings** (`core/performance/app_timings.dart`): _app start → first screen_ (from `main`) and _swipe → first
  video frame_, printed as `[perf]` lines and DevTools timeline events in debug/profile builds only.

## 4. Routing and deep links (`core/routing`, `app/router`)

- Paths are constants in `AppRoutes`; **never** use string literals in `context.go/push`. Helpers:
  `AppRoutes.user('ada')`, `.video(id)`, `.project(id)`, `.withReturn(path, from)`.
- `routerProvider` (GoRouter) uses a `refreshListenable` bumped by auth-state and onboarding-flag changes; the
  single top-level `redirect` first maps external links (`DeepLinkMapper`), then applies `auth_redirect.dart`
  (`resolveAuthRedirect`, unit-tested as a pure function):
  splash while the session is `unknown` → onboarding (first run) → login (remembers `from=`) → app; authenticated
  users are bounced away from auth screens; restricted accounts are confined.
- **Shell**: `StatefulShellRoute.indexedStack` with **four** branches (Home, Discover, Inbox, Profile) so every tab
  keeps its stack and scroll position. The bar shows **five** destinations: the centre **Create** action opens
  `/create` as a full-screen modal route (`fullscreenDialog`) pushed _above_ the shell, so closing it returns to the
  previous tab with its state intact. (Deliberate deviation from "5 branches": Create is an action, not a tab body.)
  Re-tapping the active tab pops it to its root.
- Top-level routes above the shell: `/create`, `/settings` (+ `/settings/delete-account`,
  `/settings/design-gallery` in debug builds), `/u/:username`, `/v/:id`, `/p/:id`, `/account-restricted`,
  `/not-found`. The deep-link targets are placeholders (`DeepLinkPlaceholderScreen`) until the profile/video/project
  waves replace the builder in `app_router.dart` – the route paths and parameters stay.
- **Deep links**: `DeepLinkMapper` turns `https://<host>/u/ada`, `nova://u/ada`, `…/v/<id>`, `…/p/<id>`,
  `…/reset-password?token=…`, `…/verify-email?token=…` into those locations (custom scheme: the URI host is the
  first path segment; unknown links → `/not-found`). Scheme = `APP_DEEP_LINK_SCHEME`.
  _Native registration_ – Android `intent-filter`s (App Links, `assetlinks.json`) and iOS associated domains / URL
  types – needs the final production domain and signing identities and is handled in the store-prep task; until
  then the custom scheme and in-app links are testable with `adb shell am start -a android.intent.action.VIEW -d
"nova://u/ada"` after adding the filter locally.
- Add a route: constant in `AppRoutes` → `GoRoute` in `app_router.dart` (tab roots go into the matching
  `StatefulShellBranch`) → router test in `test/app/app_router_test.dart`.

## 5. Design system and theming (`core/theme`, `core/design_system`)

**Tokens** (`nova_tokens.dart`): `NovaSpacing` (2/4/8/12/16/20/24/32/48 + `page` padding), `NovaRadii`,
`NovaElevation`, `NovaMotion` (durations + curves), `NovaSizes` (min tap target 48, button 52/40, bottom bar 64, max
content width 640), `NovaBreakpoints` (600 / 840).

**Colour** (`nova_colors.dart`): hand-tuned light and dark Material 3 `ColorScheme`s – deep indigo `#4B35C9` →
violet `#8B3FD9` brand gradient with an ember accent (`#B43F0A`; dark: lilac `#C9BFFF`, peach `#FFB59A`).
`NovaTheme` (a `ThemeExtension`, `context.nova`) adds `brandGradient`, `success`/`warning` (+ `on…`), `like`,
`verified`, `videoScrim`/`onVideo` and skeleton colours. Every foreground/background pair of the schemes is asserted ≥ 4.5:1 in `test/core/theme`. Use
`Theme.of(context).colorScheme` / `context.nova`, never raw colours.

**Typography** (`nova_typography.dart`): Inter for Latin, IBM Plex Sans Arabic for Arabic (both OFL, bundled in
`assets/fonts/` with licence files; no runtime font download). The family is chosen from the active locale; the
other family is the fallback so mixed text renders correctly.

**Theme mode / locale** persist through `AppPreferences` (`nova.pref.themeMode`, `nova.pref.locale`,
`nova.pref.onboardingSeen`).

**Motion**: animations take their timing from `NovaMotion` (150 / 200 / 300 ms). Pages keep the platform transition
at 300 ms (`nova_page_transitions.dart`); sheets pass `sheetAnimationStyle: NovaMotion.sheet`. The cover tapped in a
video grid flies into the full-screen viewer and back (`video/video_hero.dart`). Under "reduce motion", implicit and
route animations run at 5 % of their length, but scroll animations don't: check `MediaQuery.disableAnimationsOf` and
jump instead.

**Text size and states**: content scales freely with the system setting; compact navigation (bottom bar, feed tabs,
story names) stops at `NovaSizes.maxChromeTextScale` (1.3), and avatar initials don't scale. Empty and error states
offer one action where there is a next step (`EmptyState`, `ErrorState`).

**Components** (barrel `core/design_system/design_system.dart`; each has dartdoc and widget tests):

| Widget                                                                                                 | Notes                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NovaButton`                                                                                           | `variant` primary/secondary/ghost/destructive, `isLoading` (keeps label for screen readers, announces "Loading…"), `icon`, `expand`; `onPressed == null` ⇒ disabled; ≥ 48 dp |
| `NovaTextField`                                                                                        | label, helper/`errorText`, `validator`, `obscureText` with visibility toggle, `autofillHints`, `textInputAction`, a11y labels                                                |
| `NovaCard`, `NovaChip`, `NovaTag`                                                                      | surface, selectable chip, small tag                                                                                                                                          |
| `NovaAvatar`                                                                                           | network image → initials fallback; `isVerified` badge with a spoken label                                                                                                    |
| `NovaBottomBar`                                                                                        | 5 destinations (`NovaDestination`), prominent centre Create, `inboxBadgeCount`, RTL-aware                                                                                    |
| `NovaShimmer`, `NovaSkeleton*`                                                                         | loaders without extra packages (use `pump(Duration)` in tests – they animate forever)                                                                                        |
| `NovaFeedSkeleton`, `NovaProfileSkeleton`, `NovaChatSkeleton`, …                                       | content-shaped loading placeholders (feed, story, media, chat, profile, rows, form, detail, stats), one shimmer each                                                         |
| `EmptyState`, `ErrorState`                                                                             | `ErrorState(failure:, onRetry:)` maps failures to copy and shows the support reference                                                                                       |
| `OfflineBanner`, `OfflineBannerView`, `OfflineBannerScope`                                             | driven by `isOnlineProvider`                                                                                                                                                 |
| `NovaBanner`                                                                                           | inline status; `NovaBanner.failure(context, failure, onRetry:)`                                                                                                              |
| `NovaSnack`, `showNovaDialog`, `showNovaConfirmDialog`, `showNovaMessageDialog`, `showNovaBottomSheet` | feedback helpers (`context:` is a named parameter)                                                                                                                           |
| `NovaNetworkImage`                                                                                     | disk-cached (100 MB LRU, cleared on sign-out), decoded at display size, soft fade over any earlier decode; `fullResolution` for zoomable viewers                             |
| `MaxContentWidth`, `WindowSize`                                                                        | breakpoints and centred max-width column for tablets                                                                                                                         |
| `PagedListView<T>`                                                                                     | list for `PagedState<T>` (skeleton, refresh, footer spinner/retry, end-of-list)                                                                                              |
| `VideoThumbnailCard`                                                                                   | aspect-ratio-safe cover, duration badge, view count, optional `heroTag` to fly into the viewer                                                                               |
| `VideoActionRail`                                                                                      | like/comment/save/share with counts; pass `isLiked`/`likeCount` from optimistic state; semantics labels use compact counts                                                   |
| `VideoCreatorOverlay`                                                                                  | avatar, @username, follow button, caption with `#hashtag`/`@mention` tap callbacks, sound line, expand/collapse                                                              |
| `VideoProgressBar`                                                                                     | seek bar (drag + accessibility increase/decrease), no player dependency                                                                                                      |
| `FullScreenVideoFrame`                                                                                 | fits any video size into the viewport: portrait fills (`cover`, no stretching), landscape letterboxes                                                                        |

The **design gallery** (`Settings → Design gallery`, registered only when `kDebugMode`) renders all components;
switch theme/language in Settings to review dark and RTL.

## 6. Internationalisation (`core/l10n`)

- Source of truth: `lib/core/l10n/arb/app_en.arb` (template) and `app_ar.arb`. `flutter gen-l10n` (config in
  `l10n.yaml`, output `lib/core/l10n/generated/`, class `AppLocalizations`) runs automatically on `pub get`, `run`
  and `test`.
- Use `context.l10n.someKey` (extension in `core/l10n/l10n.dart`).
- **Workflow for new text**: add the key to **both** ARB files (with `@key` metadata/placeholders in the English
  file) → run `flutter gen-l10n` → use it. `test/core/l10n/arb_parity_test.dart` fails when the files drift, when
  an Arabic string drops a placeholder, or when a plain ASCII `'` is used (it breaks ICU – write `’`).
- Plurals/ICU for counts: `{count, plural, =0{…} one{…} two{…} few{…} many{…} other{…}}` (Arabic needs all
  categories). Compact numbers: `formatCompactCount(1200)` → `1.2K` / `1.2 ألف` (Latin digits); relative times:
  `formatRelativeTime(l10n, dateTime)`; dates `formatDate`.
- **RTL**: only directional geometry (`EdgeInsetsDirectional`, `AlignmentDirectional`, `PositionedDirectional`,
  `start/end`, `Icon(..., textDirection)`/`matchTextDirection` for arrows). Phone numbers, e-mails, usernames and
  URLs are forced LTR inside RTL text (see `settings_screen.dart` for the pattern).
- Locale selection: system / English / العربية, persisted; unsupported system locales fall back to English
  (`resolveSupportedLocale`). To add a language: new `app_xx.arb`, extend `supportedLocales`, add a font fallback if
  the script needs one, add it to the Settings picker and to the parity test.

## 7. Forms, validation and server errors

- `Validators` (`core/utils/validators.dart`) return a `FieldIssue?` (pure, unit-tested: email ≤ 254, username 3–30
  of `a-z 0-9 . _` without a leading/trailing `.`/`_`, password 8–128 with letter + digit, display name ≤ 50 – the
  bounds mirror the API's DTO rules). `FormValidators(l10n)` maps issues to messages
  for `NovaTextField.validator`.
- Mix `FormSubmission<T>` into a form `State`: `submit(() => …)` ignores double taps, exposes `isSubmitting`,
  `failure` and `serverError('email')` – bind the latter to `NovaTextField(errorText: …)` so contract validation
  details (`details: [{field, message}]`) appear under the right field. Remaining non-field failures go to
  `NovaBanner.failure`.
- Screens set `autofillHints`, `textInputAction` (next/done) and submit on the keyboard action.

## 8. Pagination (`core/pagination`)

```dart
class FollowersNotifier extends PagedNotifier<UserSummary> {
  @override
  Future<CursorPage<UserSummary>> fetchPage(String? cursor) =>
      ref.read(socialRepositoryProvider).followers(cursor: cursor);

  @override
  String idOf(UserSummary item) => item.id;
}

final followersProvider =
    NotifierProvider<FollowersNotifier, PagedState<UserSummary>>(FollowersNotifier.new);

// in a widget
final notifier = ref.read(followersProvider.notifier);
PagedListView<UserSummary>(
  state: ref.watch(followersProvider),
  onRefresh: notifier.refresh,
  onLoadMore: notifier.loadMore,
  onRetry: notifier.retry,
  empty: EmptyState(icon: Icons.group_outlined, title: context.l10n.noFollowers),
  itemBuilder: (context, user, index) => UserTile(user: user),
);
```

`PagedNotifier` loads the first page on build (`autoLoad`), `loadMore` appends with de-duplication by `idOf` and
stops at `nextCursor == null`, `refresh` replaces items (stale responses are discarded), `retry` repeats the failed
operation. Optimistic helpers: `updateItem(id, transform)`, `removeWhere`, `prepend`. For `family`/`autoDispose`
providers mix in `PagedLoaderMixin<T>` and return `initPaging(ref)` from `build`.

## 9. Adding a feature – checklist

Example: "Followers" under `features/social`.

1. **Folder**: `lib/features/social/{data,domain,presentation}`.
2. **Models**: contract view models used elsewhere go to `lib/shared/models/` (Freezed + json, names as in
   contract §2); feature-local DTOs stay in `data/`.
3. **Domain**: `SocialRepository` interface (returns entities/`CursorPage`, throws `AppFailure`).
4. **Data**: `SocialRemoteDataSource(ApiClient)` + `SocialRepositoryImpl`; providers in
   `features/social/social_providers.dart` (`Provider<SocialRepository>`).
5. **Presentation**: `PagedNotifier`/`AsyncNotifier` controllers, screens built from design-system components;
   states: loading (skeleton) / empty (`EmptyState`) / error (`ErrorState` + retry) / content.
6. **Routing**: constant in `AppRoutes`, `GoRoute` in `app_router.dart`; deep-link-able pages must use the
   documented path patterns.
7. **Strings**: both ARB files; verify in Arabic.
8. **Run** `tool/bootstrap.sh` (when annotations changed), then `dart format .`, `flutter analyze`, `flutter test`.
9. **Tests**: repository/controller with `FakeHttpAdapter`, screen widget tests (en/ar, light/dark, loading/empty/
   error), plus an a11y guideline test for new screens (see §10).
10. Update this guide if you introduce a new cross-cutting convention.

Inbox badge: `unreadInboxCountProvider` (`features/inbox/inbox_providers.dart`) is real: unread messages
(`/conversations/unread-count` + realtime `unread:update`) plus unread notifications; the shell watches it.

## 10. Testing

- Run: `flutter test -j 2` (≈ 370 tests, ~1 min, no device; `-j 2` is faster than more workers on small
  machines). Also required green: `dart format --set-exit-if-changed .` and `flutter analyze`.
  Use `eventually(() => condition)` from `test/support/harness.dart` instead of fixed sleeps for debounces/async.
- **Contract conformance**: `FakeHttpAdapter` validates _every_ request made in _any_ test against
  `packages/shared-contracts/openapi.json` (`test/support/openapi_contract.dart`: path/method, query params, body
  fields, required fields, types, enums); violations fail the test (opt out with `contractCheck: false`, only the
  transport test does). `test/contract/openapi_conformance_test.dart` additionally scans `lib/**` call sites for
  paths/methods/query keys and compares app enums (`ShareChannel`, `ReportReason`, …) and every `@JsonValue` to the
  spec. This replaced a path-constant registry refactor: it checks the code actually used, with no churn. Layout mirrors `lib/`; `test/support/` holds the harness.
- **Harness** (`test/support/harness.dart`): `TestHarness.create({tokens, preferences, online, withDefaultRoutes})`
  gives `overrides` (in-memory token store, fake connectivity, `FakeHttpAdapter`, fixed `PackageInfo`, in-memory
  `SharedPreferences`), `.app(child:, locale:, brightness:)`, `.container()`; helpers `pumpWrapped`, `signedInRoutes`.
  Stub HTTP with `h.http.onJson('GET', '/me', 200, meJson())`, `on(...)` (handlers, delays, offline via
  `FakeResponse.offline()`/`.apiError(status, code, …)`), `onSequence(...)`, and assert with `requestsTo(method, path)`.
  Fixtures: `meJson`, `tokensJson`, `authResponseJson`, `seededTokens`.
- **No real network, no real secure storage, no real timers beyond `pump(Duration)`.**
- Quirks worth knowing: semantics finders need `tester.ensureSemantics()`; shimmers/progress indicators never
  settle (use `pump(Duration)`); go_router navigation is asynchronous (pump several 100 ms frames after a tap;
  read the location from `currentConfiguration.matches.last`); simulate deep links through the
  `flutter/navigation` channel (`pushRouteInformation`); `tester.getSize` ignores transforms, use `getRect`.
- **Accessibility** (`test/a11y`): `labeledTapTargetGuideline`, `androidTapTargetGuideline`, `iOSTapTargetGuideline`
  for key screens in light/dark × en/ar. `textContrastGuideline` is a pixel heuristic that produces false results
  with bundled fonts/Arabic glyphs, so it runs on English variants only; **palette contrast is verified numerically**
  in `test/core/theme/theme_test.dart`.
- **Optional smoke test against a running API** (`test/smoke/api_smoke_test.dart`, skipped by default; 3 tests):
  (1) auth lifecycle (register, `/me`, refresh rotation, logout, `/me/delete`); (2) creator journey: config,
  categories, draft + signed PUT upload + upload-complete, **real worker transcoding**, publish, feeds, like/save/
  share/comment, follow, conversation + REST message, notifications, search, settings, delete; (3) breadth over
  blocks, follow requests, discover, projects, sessions, devices, stories, analytics, share metadata. Needs `ffmpeg`
  on the PATH and the video worker running (see below):

  ```bash
  flutter test test/smoke --dart-define=NOVA_SMOKE_API_URL=http://localhost:3000
  ```

  It creates throw-away accounts (unique e-mail/username per run) – use a development database. Any mismatch with
  the contract should be reported to the API owner rather than worked around in the app. Last run (private DB,
  built API + worker, local storage): 3/3 passed in ~4 s, HLS output verified; no mismatches.

  Isolated recipe (own DB, private ports): create a DB, `prisma migrate deploy` + `npx tsx prisma/seed.ts`
  (categories are cached 300 s in Redis key `cache:categories:active`; delete it after seeding), build API and
  worker (`tsc --outDir`), start both with the same `DATABASE_URL`, `REDIS_URL` (own db index), `QUEUE_PREFIX`,
  `STORAGE_LOCAL_DIR`, `INTERNAL_API_TOKEN` (+ `API_INTERNAL_URL` for the worker), raised throttle limits, a private
  `PORT`; run the test with the `--dart-define` above; stop everything and drop the DB afterwards.

## 11. Running against the API

1. `scripts/dev-setup.sh` (Postgres, Redis, Mailpit, schema, seed) and `npm run start:dev -w @nova/api`.
2. Android emulator reaches the host as `10.0.2.2`, iOS simulator as `localhost`, a device via the LAN IP:
   `flutter run --dart-define=API_BASE_URL=http://10.0.2.2:3000`.
3. Cleartext HTTP is allowed only by the **debug** Android manifest (`android/app/src/debug`); release builds must
   use HTTPS. On iOS `Info.plist` only enables `NSAllowsLocalNetworking` (localhost/LAN development).
   To test on a real iPhone from Windows, see [IPHONE_TEST.md](IPHONE_TEST.md).
4. E-mail links (verification/reset) arrive in Mailpit (<http://localhost:8025>); open them on the device/simulator
   (`xcrun simctl openurl booted "nova://verify-email?token=…"`, `adb shell am start -a android.intent.action.VIEW -d …`)
   once the native link registration of the store-prep task exists, or paste the token into the in-app screens.

## 12. Known limitations / follow-ups

- Native builds were never run (no Android SDK/Xcode/device). Release signing, App Links/associated domains
  verification, FCM, real crash reporter: see `docs/STORE_RELEASE.md` and `PUSH_NOTIFICATIONS.md`.
- Push is a `NoopPushService` (no FCM); the realtime socket delivers in-app notifications.
- A grid→viewer hand-off passes the loaded list via route `extra`; on a cold `/v/:id` deep link the viewer shows
  that single video (no neighbours).
- `ProfileView` has no `canMessage`; "Message" always tries `openConversationWithUser` and shows the server error.
- `minAppVersion` gating from `GET /config` is not implemented.
- The runtime config is loaded once at startup (no automatic retry; defaults apply when it fails).
- Identity placeholders: application id/bundle id `com.example.nova`, privacy/terms URLs.

## 13. Inbox, chat, notifications, stories

**Realtime (`core/realtime`).** `RealtimeClient` is the interface features use; `SocketRealtimeClient` implements it
over a `RealtimeSocket` (production: `SocketIoRealtimeSocket` on `socket_io_client`, namespace `/realtime`, JWT in the
handshake `auth.token`, never in the URL). Tests inject `FakeRealtimeSocket`/`FakeRealtimeClient`
(`test/support/fake_realtime.dart`; the shared harness already overrides the socket factory so nothing opens a real
connection). Each attempt uses a fresh socket; a token expiring within 30 s is refreshed first; `unauthorized` ⇒
refresh + reconnect (max 2 consecutive, then give up); other failures ⇒ exponential back-off (1 s … 30 s, ±20 %
jitter). `realtimeLifecycleProvider` (watched by `AppShell`) connects when signed in **and** foregrounded and
disconnects on logout/background. `message:new` is auto-acked (⇒ DELIVERED). `ConnectionIndicator` shows the state.
Events are decoded into the sealed `RealtimeEvent` family (`realtime_event.dart`).

**Chat (`features/chat`).** `chatControllerProvider(conversationId)` holds the newest-first timeline. Sending is
optimistic (`local:<clientMessageId>`); `MessageSender` uses the socket ack and falls back to REST on not-connected or
ack timeout, always with the same `clientMessageId` (idempotent). Offline/timeout ⇒ `queued` (flushed on reconnect or
connectivity), anything else ⇒ `failed` with retry/discard. A `403` blocks the composer. Media: pick ⇒ upload to the
signed URL (`POST /uploads`, `CHAT_IMAGE`/`CHAT_VIDEO`, progress) ⇒ send with `uploadId`. **The offline queue is in
memory only**: queued messages are lost if the process is killed. Delete: _me_ any message, _everyone_ only own
messages within 48 h (tombstone). Typing: `typing:start` once (refreshed every 4 s), `typing:stop` after 3 s idle.
Entry points for other features:

- `openConversationWithUser(context, userId)` (profile "Message" button) / `AppRoutes.chatWithUser(userId)`.
- `showShareToChatSheet(context, ShareVideo|ShareProject|ShareProfile)` – picks a user/conversation and sends
  `SHARED_VIDEO/PROJECT/PROFILE`. Shared cards open `AppRoutes.video/project/user`.

**Notifications.** `notificationsProvider` (paged, realtime prepend, mark read/all/delete with rollback) and
`unreadNotificationsProvider`. Navigation target is derived in `notification_target.dart` from `entityType`
(`VIDEO|COMMENT|USER|PROJECT|CONVERSATION`) and `data.videoId/projectId/conversationId/username`, falling back to the
notification type. **These key names are assumptions** of the contract's free-form `data`; adjust there when the
backend settles them.

**Stories** (flag `featureFlagsProvider.stories`). Everything lives in `features/stories`; delete the folder, the two
routes and the tray usage to remove it. `StoriesTray` (flag-gated, renders nothing when off) is shown at the top of the
Inbox; **F1/Home integrators can drop the same widget at the top of Home**. Routes (`storyViewer`, `storyCreate`) are
registered unconditionally because the router is built before `/config` loads; the tray/create entry is the gate.
`StoryTimeline` (pure, unit-tested with manual ticks) drives progress segments; the viewer ticks it every 50 ms.

**Push.** See [PUSH_NOTIFICATIONS.md](PUSH_NOTIFICATIONS.md): `firebase_messaging` is not added; a no-op
`PushService` + device registration flow ships. Delivery is **unverified**.

**Not verified on device.** No Android SDK/Xcode/device was available: camera/gallery picking, video playback, real
Socket.IO transport and push were only exercised through fakes/unit/widget tests.

## 14. Video feed & creation

**Layout.** `features/video_feed` (Home), `features/comments` (sheet), `features/video_create` (create flow + drafts);
shared pieces live in `shared/video` (`VideoRepository`, `VideoUploader`, `UploadManager`, `PlayerHandle`),
`shared/models` (`video_upload_models`, `comment_view`, `report_reason`) and `shared/widgets`
(`report_sheet`, `upload_progress_chip`). `HomeScreen` replaces the placeholder (tabs For You / Following / Latest,
`feedProvider(kind)` keeps items and page index per tab; the selected kind is `selectedFeedProvider`).

**Playback.** `VideoControllerPool` (`features/video_feed/playback`) is plain Dart over `PlayerHandle` (an interface
over `VideoPlayerController`; production `VideoPlayerHandle`, tests `FakeHandle`). `FeedPager` tells it the window
(current, next, previous – hard cap 3); everything else is disposed immediately, existing players are reused, only the
current video initialises right away (neighbours wait until it is ready/failed) and only one plays. HLS is tried
first, MP4 is the fallback on the same `PooledPlayer`. The pager pauses on app background, when `TickerMode` is off
(inactive shell branch) and when `/` is not the top route; mute is persisted (`AppPreferences.feedMuted`). Views are
reported once per viewing (`ViewTracker`: ≥ 1 s, `completed` at 90 % or after a loop). Portrait video fills, landscape
is letterboxed (`FullScreenVideoFrame`); no stretching. The poster stays until the player paints its first frame
(position past zero), then the video crossfades in; the spinner appears only after 400 ms of buffering. Like/save/follow
are optimistic with rollback; a repeated tap
while a request is in flight is ignored; follow flips every loaded video of that creator. Share uses `share_plus` with
the `shareUrl` from `POST /videos/:id/share` (sent with `channel: 'system'`).

**Create flow.** `/create` (fullscreen modal) → pick (gallery or camera via `image_picker`) → preview with trim
(`TrimEditor`, `RangeSlider`, min 1 s, max = `limits.maxVideoSeconds`, sent as `trimStartMs/trimEndMs`; **the server
trims**) and cover (`CoverPicker`: frame time `coverTimeMs`, relative to the _source_ file, or a custom image uploaded
first as `VIDEO_COVER`) → details (caption, hashtags typed or as chips, category from `GET /categories`, description,
visibility, comments) → **Publish** or **Save draft**. Field limits (caption 2200, description 2000, 10 hashtags, tag 30) are client assumptions – the API revalidates. Drafts: `/create/drafts` (list from `GET /me/drafts`, delete) and
`/create/drafts/:id` (edit, `PATCH` then publish, resume an interrupted upload). F2’s `AppRoutes.draftVideos`
(`/profile/drafts`) is not wired; point it at `AppRoutes.createDrafts` or add an alias.

**Upload protocol.** `VideoUploader`: `POST /videos` → `PUT` the file stream to the signed URL (a separate `Dio` with
**no** auth interceptor, so the bearer token never reaches storage) with `onSendProgress` → `POST
/videos/:id/upload-complete` → poll `GET /videos/:id/status` (2 s, 15 min cap) until `READY` → `POST /publish` when
requested. Transient failures (offline, timeout, 5xx, 429) are retried with back-off 1/2/4 s (4 attempts); a 403 or an
expired `expiresAt` refreshes the URL via `POST /videos/:id/upload-url` (≤ 2×); cancelling aborts the PUT and deletes
the draft. `UploadManager` is a non-auto-dispose provider, so the upload survives leaving the screen;
`UploadProgressChip` shows progress/cancel/retry on Home and in the create flow. The draft id, file path and publish
flag are persisted (`pendingUpload`), so after a kill the create screen offers **Resume**.

**Camera decision.** No `camera` plugin: `image_picker` video capture opens the system camera, needs no extra Android
permission and keeps the dependency/permission surface minimal. In-app recording (filters, countdown, multi-clip) would
need `camera` later. iOS `Info.plist` has `NSCameraUsageDescription`, `NSMicrophoneUsageDescription` and
`NSPhotoLibraryUsageDescription` (photo access is only requested by the gallery picker); `AndroidManifest.xml` needs
nothing beyond `INTERNET`/`ACCESS_NETWORK_STATE` (the photo picker and system camera intent need no permission).

**Tests.** `test/features/video_feed` (pool lifecycle/cap/reuse/fallback, view tracker, feed notifier, item widget),
`test/features/comments` (sheet states, RTL/dark), `test/features/video_create` (form validation, trim/cover widgets),
`test/shared` (uploader with a stream-draining fake adapter: progress, back-off, cancel, expiry refresh; manager).
**Not verified on device:** real HLS/MP4 playback, scrubbing, camera/gallery, native permission prompts, large uploads.

## 15. Profiles, discovery, settings

**Features.** `features/discover` (overview, category, hashtag, trending/popular/suggested lists), `features/search`
(debounced suggestions, tabs All/Users/Videos/Hashtags/Categories/Projects, filters, history), `features/profile`
(own + other profiles, follow lists, follow requests, blocked users, edit profile), `features/projects` (detail, form,
portfolio links), `features/settings` (home + privacy, security/sessions, password, email, notification preferences, data,
verification), `features/analytics`, `features/deep_links` (`/v/:id` single-video page). Shared pieces live in
`shared/{social,lists,forms,share,widgets}`; `core` imports none of them.

**Patterns.** Follow state is one provider (`followOverridesProvider`) so a follow in search shows on the profile:
optimistic flip, rollback + rethrow on failure. Likes (projects), settings, notification prefs, sessions and search
history use the same optimistic-with-rollback shape. Paged lists use `PagedLoaderMixin`. Search debounce is
`searchDebounceProvider` (override in tests); stale suggestion responses are dropped. Settings: language/theme are saved
locally first, then pushed best-effort with `PATCH /me/settings` (server values are **not** pulled into the local
theme/language on login yet). Own profile = `GET /users/:username` (+ `/me` refresh). Concrete repositories are exposed
through overridable providers (no interfaces). Analytics and verification payloads are not fixed by the contract and are
parsed tolerantly. Editing a project re-sends images only when new ones are picked (full replace). Data export copies the
JSON to the clipboard. Charts are a small `CustomPainter` (`SeriesChartPainter`, mirrors in RTL).

**Deep links & share.** Decision: Flutter's built-in deep-link handling + `go_router` (`flutter_deeplinking_enabled`),
no `app_links`. `DeepLinkMapper` maps `https://<host>/u/:username`, `/v/:id`, `/p/:id` and `nova://u/…` to routes;
signed-out links survive login. Sharing uses `share_plus` with the API-provided share URLs (`ShareService`).

**Store-release placeholders (must be replaced before release).**

- Android: `manifestPlaceholders` in `android/app/build.gradle.kts` default to scheme `nova` and host
  `novaapp.example.com`; override with `-PdeepLinkScheme=… -PdeepLinkHost=…`. The https filter uses `autoVerify`: host
  `/.well-known/assetlinks.json` with the release signing SHA-256.
- iOS: `ios/Flutter/Brand.xcconfig` `APP_DEEP_LINK_SCHEME` / `APP_LINK_HOST` feed `Info.plist` (`CFBundleURLTypes`) and
  `Runner/Runner.entitlements` (`applinks:`). Host `/.well-known/apple-app-site-association` for paths `/u/*`, `/v/*`,
  `/p/*`. `CODE_SIGN_ENTITLEMENTS` is set in the project; verify the entitlements/Associated Domains capability in Xcode.
- None of this was built or run (no Android SDK/Xcode/device available).

**Tests.** `test/features/{search,profile,projects,settings,analytics}` and `test/shared/follow_overrides_test.dart`
(optimistic rollback, debounce, repositories with the fake adapter, profile public/private/blocked/own, RTL/dark,
form validation, settings toggles, painter).
