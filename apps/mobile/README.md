# PROJECT_NOVA – mobile app (`apps/mobile`)

Flutter (Dart 3.11 / Flutter 3.41) client for Android and iOS. This folder is the **foundation** the feature
teams build on: networking, auth, design system, theming, i18n/RTL, routing and test tooling are done; the video
feed, create/upload, discovery, social and messaging screens plug into it.

The long-form guide (architecture, conventions, adding a feature, l10n, testing, deep links) is
[`docs/development/MOBILE_DEVELOPMENT.md`](../../docs/development/MOBILE_DEVELOPMENT.md). The API it talks to is
specified in [`docs/api/API_CONTRACT.md`](../../docs/api/API_CONTRACT.md).

> **Identity placeholders.** Application id / bundle id is `com.example.nova` and the privacy/terms URLs are
> `https://example.com/...` until the store-prep task replaces them. The product name is a single setting
> (`APP_NAME`, default `PROJECT_NOVA`).

## Quick start

```bash
cd apps/mobile
tool/bootstrap.sh            # flutter pub get + gen-l10n + build_runner (generated code is NOT committed)
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:3000     # Android emulator → host machine
# iOS simulator:  flutter run --dart-define=API_BASE_URL=http://localhost:3000
```

Start the backend first (`scripts/dev-setup.sh`, then `npm run start:dev -w @nova/api`); verification and
password-reset e-mails land in Mailpit (<http://localhost:8025>). A physical device needs the host's LAN address
(`--dart-define=API_BASE_URL=http://192.168.x.y:3000`).

### Build-time configuration (`--dart-define`)

| Define                 | Default                                                          | Purpose                                      |
| ---------------------- | ---------------------------------------------------------------- | -------------------------------------------- |
| `API_BASE_URL`         | `http://10.0.2.2:3000` (Android) / `http://localhost:3000` (iOS) | API host (without `/api/v1`)                 |
| `WS_URL`               | = `API_BASE_URL`                                                 | Socket.IO host (used by the messaging wave)  |
| `APP_NAME`             | `PROJECT_NOVA`                                                   | Display name inside the app                  |
| `APP_DEEP_LINK_SCHEME` | `nova`                                                           | Custom URL scheme (`nova://u/ada`)           |
| `PRIVACY_POLICY_URL`   | `https://example.com/privacy`                                    | Linked from register + settings              |
| `TERMS_OF_SERVICE_URL` | `https://example.com/terms`                                      | Linked from register + settings              |

Read them only through `appConfigProvider` (`lib/core/config/app_config.dart`).

## Everyday commands

```bash
tool/bootstrap.sh                                  # after a fresh clone or after changing @freezed/@JsonSerializable classes
tool/bootstrap.sh --watch                          # build_runner in watch mode while developing
dart format .                                      # CI: dart format --set-exit-if-changed .
flutter analyze                                    # must report zero issues
flutter test                                       # 240+ tests (unit, widget, a11y); no emulator needed
flutter test test/smoke --dart-define=NOVA_SMOKE_API_URL=http://localhost:3000   # optional: real-API smoke check
flutter test test/app                              # a folder / a single file works as usual
flutter build bundle --target-platform=linux-x64   # compiles the whole app + assets without an Android SDK/Xcode
```

CI order: `tool/bootstrap.sh` → `dart format --set-exit-if-changed .` → `flutter analyze` → `flutter test`.
Native `flutter build apk|ios` needs the Android SDK / Xcode and is part of the store-prep task.

## Generated code (decision)

`*.g.dart`, `*.freezed.dart` and `lib/core/l10n/generated/` are **not committed** (`.gitignore`). A clean
checkout builds with `tool/bootstrap.sh`; `flutter pub get`, `flutter run` and `flutter test` regenerate the
l10n classes automatically, but `build_runner` must be run explicitly (the script does it).

## Structure

```
lib/
  main.dart                      entry point → app/bootstrap.dart
  app/                           composition root: bootstrap (error zone, ProviderScope), NovaApp,
    router/                      GoRouter (app_router.dart), shell (app_shell.dart), auth guard (auth_redirect.dart)
  core/                          feature-agnostic building blocks – must NOT import features/
    config/  connectivity/  errors/  network/  storage/  pagination/  routing/  utils/
    design_system/               Nova* widgets, state views, video UI blocks (barrel: design_system.dart)
    theme/                       tokens, colour schemes, typography, ThemeData, theme-mode controller
    l10n/                        ARB files, generated AppLocalizations, locale controller, failure/validator messages
  features/<feature>/            data/ (DTO + datasource + repository impl) · domain/ (entities, repository
                                 interface, use cases) · presentation/ (controllers, screens, widgets)
  shared/models/                 contract view models used by several features (MeView, UserSummary, …)
assets/fonts/                    Inter (Latin) + IBM Plex Sans Arabic, both SIL OFL (licence files included)
test/                            mirrors lib/; test/support has the harness, fake HTTP adapter and fixtures
tool/bootstrap.sh                reproducible setup
```

Dependency rule: `features → core`, `app → everything`, `core ↛ features`. Features talk to each other only through
`shared/` models or `app/` routes.

## What is already in place (reuse it, do not re-invent it)

| Need                          | Use                                                                                         | Path |
| ----------------------------- | ------------------------------------------------------------------------------------------- | ---- |
| HTTP + auth + refresh         | `apiClientProvider` → `ApiClient.get/post/put/patch/delete` (decoded JSON out, typed `AppFailure` thrown) | `core/network/` |
| Typed errors                  | `AppFailure` sealed hierarchy (`OfflineFailure`, `ValidationFailure.errorFor(field)`, …)    | `core/errors/` |
| Localised failure text        | `context.l10n` + `failure.localizedMessage(l10n)`                                           | `core/l10n/failure_messages.dart` |
| Cursor pagination             | `CursorPage<T>`, `PagedNotifier<T>` / `PagedLoaderMixin<T>` + `PagedListView<T>`            | `core/pagination/`, `core/design_system/paged_list_view.dart` |
| Form boilerplate              | `FormSubmission` mixin, `Validators`, `FormValidators(l10n)`                                | `core/utils/`, `core/l10n/form_validators.dart` |
| Session / current user        | `authControllerProvider`, `authStateProvider`, `currentUserProvider` (`MeView?`)             | `features/auth/presentation/controllers/` |
| Feature flags + limits        | `featureFlagsProvider`, `runtimeConfigProvider` (`GET /config`)                              | `features/runtime_config/` |
| Connectivity                  | `isOnlineProvider`, `OfflineBannerScope` (already in the shell)                              | `core/connectivity/`, `core/design_system/offline_banner.dart` |
| Theme / locale preferences    | `themeModeControllerProvider`, `localeControllerProvider`, `AppPreferences`                  | `core/theme/`, `core/l10n/`, `core/storage/` |
| Routes                        | `AppRoutes.*` constants + `go_router`                                                       | `core/routing/routes.dart`, `app/router/app_router.dart` |
| Number / time formatting      | `formatCompactCount`, `formatRelativeTime`                                                  | `core/utils/` |
| Crash reporting hook          | `CrashReporter` (no-op default), `crashReporterProvider`                                     | `core/errors/crash_reporter.dart` |

### Design-system components (`import 'package:nova_app/core/design_system/design_system.dart';`)

`NovaButton` (primary/secondary/ghost/destructive, loading, icon) · `NovaTextField` · `NovaCard` · `NovaAvatar`
(+ verified badge) · `NovaChip` / `NovaTag` · `NovaBottomBar` (5 destinations, centre Create, inbox badge) ·
`NovaShimmer` / `NovaSkeleton*` · `EmptyState` · `ErrorState` (retry) · `OfflineBanner*` · `NovaBanner` · `NovaSnack` ·
`showNovaDialog` / `showNovaConfirmDialog` / `showNovaBottomSheet` · `NovaNetworkImage` · `MaxContentWidth` +
`WindowSize` (responsive) · `PagedListView`.

Video building blocks (stateless; no player dependency): `VideoThumbnailCard`, `VideoActionRail`,
`VideoCreatorOverlay` (hashtag/mention parsing), `VideoProgressBar`, `FullScreenVideoFrame`
(`core/design_system/video/`).

In debug builds **Settings → Design gallery** shows every component in light/dark and LTR/RTL.

## Conventions for feature authors (short version)

1. **New feature = new folder** `lib/features/<name>/{data,domain,presentation}`; add its route constant to
   `AppRoutes` and one `GoRoute` to `app_router.dart` (tab content goes into the matching shell branch).
2. **Riverpod `Notifier`/`AsyncNotifier`** (no provider codegen). Read the API only through a repository, never
   `ApiClient` from a widget. Throw/propagate `AppFailure`; show it with `ErrorState` / `NovaBanner.failure`.
3. **No hard-coded user-facing strings** – add keys to **both** `app_en.arb` and `app_ar.arb` (a test enforces
   parity); use `’` not `'` in ARB text; plural/ICU for counts.
4. **Directional layout only**: `EdgeInsetsDirectional`, `AlignmentDirectional`, `start/end`; mirror icons with
   `matchTextDirection`. Check Arabic (`Locale('ar')`) in widget tests.
5. **Every interactive element has a semantic label and ≥ 48 dp target**; colours come from `Theme`/`context.nova`
   (never raw `Color(0x…)`), spacing/radii from `NovaSpacing`/`NovaRadii`.
6. **Lists use `PagedNotifier` + `PagedListView`** (dedupe, retry, pull-to-refresh, end-of-list for free).
7. **Tests** use `test/support/harness.dart` + `FakeHttpAdapter`; never hit the network.
8. Logs: `AppLogger` only (debug builds), never tokens/passwords/PII.

See the guide for details and examples.

## Deep links

Routes exist for `/u/:username`, `/v/:id`, `/p/:id`, `/reset-password?token=` and `/verify-email?token=`; both
`https://<host>/...` and `nova://...` links are mapped to them (`DeepLinkMapper`). Registering Android App Links
intent-filters and iOS associated domains/URL types with the production domain is part of the store-prep task
(it needs the final domain and signing identities); the in-app handling is complete and tested.

## Known limitations

* No native (`apk`/`ipa`) build was possible in the authoring environment (no Android SDK/Xcode); analysis, tests
  and `flutter build bundle` were run instead.
* `flutter_riverpod` is pinned to 2.6.x (3.x does not support the pinned Flutter SDK yet).
* Minimum-app-version gating from `GET /config` is not implemented yet.
