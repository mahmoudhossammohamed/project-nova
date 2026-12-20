# Store release preparation (mobile)

> **Nothing here has been executed.** No Android/iOS build, signing, upload or store submission was performed
> (the authoring environment had no Android SDK, Xcode, device or store accounts). This document records the
> native configuration that _was prepared_ and the steps still required. Verify everything on real toolchains.

## 0. CI build of signed artifacts (`mobile-release.yml`)

The manual workflow `.github/workflows/mobile-release.yml` (`workflow_dispatch`, inputs `platform`, `build_name`,
`build_number`) builds a signed Android App Bundle and/or iOS IPA and attaches them as **workflow artifacts**. It never
uploads to Google Play or App Store Connect; you download, test on devices and submit manually. A preflight job fails
fast, listing what is missing, when the signing configuration is absent.

| Kind     | Name                                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Variable | `API_BASE_URL` (required, e.g. `https://api.example.com`), `WS_URL` (optional)                                                                          |
| Android  | secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`                                             |
| iOS      | secrets `IOS_CERTIFICATE_P12_BASE64`, `IOS_CERTIFICATE_PASSWORD`, `IOS_PROVISIONING_PROFILE_BASE64`, `IOS_TEAM_ID`, `IOS_BUNDLE_ID`, `IOS_PROFILE_NAME` |

Encode files with `base64 -w0 file`. Store the secrets in a protected GitHub Environment with required reviewers if
possible. **Unverified:** the workflow passed `actionlint` only; it was never run (no Flutter SDK, Android SDK, Xcode or
signing material was available), so expect to debug the first real run, particularly the iOS signing steps.

## 1. Identity placeholders (change before the first build)

| Item                                | Where                                                                          | Current                        |
| ----------------------------------- | ------------------------------------------------------------------------------ | ------------------------------ |
| Android `applicationId` / namespace | `apps/mobile/android/app/build.gradle.kts`                                     | `com.example.nova`             |
| iOS bundle id                       | `ios/Runner.xcodeproj` (`PRODUCT_BUNDLE_IDENTIFIER`, tests use `.RunnerTests`) | `com.example.nova`             |
| Deep-link host / scheme             | Gradle `-PdeepLinkHost -PdeepLinkScheme`; `ios/Flutter/Brand.xcconfig`         | `novaapp.example.com` / `nova` |
| App name                            | `AndroidManifest.xml` label, `Info.plist`                                      | placeholder                    |
| Privacy / Terms URLs                | API env `PRIVACY_POLICY_URL`, `TERMS_OF_SERVICE_URL` (served by `GET /config`) | unset                          |
| Icons / splash                      | generated placeholders                                                         | see §5                         |

## 2. Android

Prepared in the repo:

- **Release signing** reads `apps/mobile/android/key.properties` when it exists (falls back to the debug key so
  `flutter run --release` works). `key.properties`, `*.keystore`, `*.jks` are git-ignored — never commit them.
- **R8 / resource shrinking** enabled for release (`isMinifyEnabled`, `isShrinkResources`) with
  `android/app/proguard-rules.pro` (Play Core `-dontwarn`, keep attributes). A release build must be smoke-tested
  on a device; add keep rules if a plugin breaks under R8.
- **Permissions** (reviewed): only `INTERNET` and `ACCESS_NETWORK_STATE`. Camera/gallery use system intents
  (`image_picker`), so no `CAMERA`/storage permissions are declared. Add `POST_NOTIFICATIONS` (Android 13+) when FCM
  lands. Cleartext HTTP exists only in the _debug_ manifest; release must use HTTPS.
- **Manifest**: custom-scheme intent filter, https App Link filter (`autoVerify`) for `/u/`, `/v/`, `/p/`, and
  a `<queries>` entry for https `VIEW` (url_launcher package visibility on Android 11+).

Create the key and `key.properties`:

```bash
keytool -genkey -v -keystore ~/nova-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
# apps/mobile/android/key.properties (NOT committed)
storePassword=…
keyPassword=…
keyAlias=upload
storeFile=/absolute/path/to/nova-upload.jks
```

Use Play App Signing (upload key ≠ app signing key). Build: `flutter build appbundle --release --dart-define=API_BASE_URL=https://api.<domain> …`.

Checklist:

- [ ] Final `applicationId`; versionName/versionCode (`pubspec.yaml` `version: x.y.z+build`)
- [ ] Host `https://<domain>/.well-known/assetlinks.json` with the Play signing SHA-256; verify with `adb shell pm get-app-links`
- [ ] Release APK/AAB tested on device (R8, deep links, upload, playback, rotation, RTL)
- [ ] `google-services.json` + FCM (see `docs/development/PUSH_NOTIFICATIONS.md`), `POST_NOTIFICATIONS`
- [ ] Target API level meets the current Play requirement (`flutter.targetSdkVersion` follows the Flutter SDK; re-check)
- [ ] Play Console: Data safety form (§6), content rating (UGC), target audience, ads declaration (none), app access
      instructions for reviewers (demo account), privacy policy URL, **account deletion URL** (§7)

## 3. iOS

Prepared in the repo:

- **Info.plist**: camera, microphone and photo-library usage strings present; `ITSAppUsesNonExemptEncryption=false`
  (HTTPS only — confirm with legal); URL scheme `$(APP_DEEP_LINK_SCHEME)`.
- **ATS**: only `NSAllowsLocalNetworking` (dev against localhost/LAN). Production API must be HTTPS; do not add
  `NSAllowsArbitraryLoads`.
- **Associated domains** entitlement `applinks:$(APP_LINK_HOST)` (`Runner.entitlements`).
- **Privacy manifest** `ios/Runner/PrivacyInfo.xcprivacy` added and registered in the Runner target resources:
  no tracking; collected data (linked, app functionality): email, user ID, photos/videos, other user content;
  required-reason APIs: UserDefaults `CA92.1`, file timestamp `C617.1`, disk space `E174.1`. **Review** against the
  final plugin set (plugins ship their own manifests; Xcode "Generate Privacy Report" aggregates them) and add
  diagnostics/crash-reporter/analytics data types if those are added.
- Deployment target iOS 13.0 (raise if plugins require it).

Checklist:

- [ ] Final bundle id, Team, provisioning (Automatic signing or fastlane match); Release configuration signed
- [ ] Host `https://<domain>/.well-known/apple-app-site-association` (appID `TEAMID.bundleid`, paths `/u/*`, `/v/*`, `/p/*`)
- [ ] Push Notifications + Background Modes (remote notifications) capabilities, APNs key in Firebase
- [ ] Add `NSPhotoLibraryAddUsageDescription` only if saving media is added
- [ ] `flutter build ipa --release …`, upload with Transporter / Xcode Organizer, TestFlight round
- [ ] App Store Connect: privacy nutrition label (§6), age rating (UGC → 17+ or per questionnaire), support URL,
      privacy policy URL, review notes + demo account, **Sign in/Account deletion** (§7), screenshots (6.7", 6.5", iPad if supported)

## 4. Signing summary

| Platform | Secret                                             | Stored in                           | Never |
| -------- | -------------------------------------------------- | ----------------------------------- | ----- |
| Android  | upload keystore + `key.properties`                 | CI secret store / developer machine | git   |
| iOS      | distribution cert, provisioning, APNs key          | Apple account / CI secrets          | git   |
| Firebase | `google-services.json`, `GoogleService-Info.plist` | CI-injected                         | git   |

## 5. Icons and splash

Placeholders (an "N" mark on a gradient) are generated offline, with no package dependency, by:

```bash
cd apps/mobile && dart run tool/generate_placeholder_icons.dart
```

It writes Android `mipmap-*/ic_launcher.png`, `drawable-nodpi/launch_logo.png` (used by `launch_background.xml`) and
the full iOS `AppIcon.appiconset` (opaque, no alpha as App Store requires) plus `LaunchImage*.png`.
For production, supply real artwork: adaptive icon (foreground/background/monochrome) for Android 8+/13+, a 1024×1024
opaque iOS icon, and optionally adopt `flutter_launcher_icons` / `flutter_native_splash` (not run here; they need
network access to resolve packages). Android 12+ uses the system splash from the launcher icon — set
`windowSplashScreenBackground`/`windowSplashScreenAnimatedIcon` in `values-v31/styles.xml` if branding is required.

## 6. Privacy policy, terms and data-safety guidance

- The app shows privacy/terms links from `GET /config` (`links.*`) with `AppConfig` fallbacks; they open externally
  (`lib/core/utils/external_link.dart`). Set `PRIVACY_POLICY_URL` / `TERMS_OF_SERVICE_URL` on the API and publish the pages.
- Data the app handles (declare in Play Data safety / App Store labels; all linked to the user, none used for tracking,
  encrypted in transit): email address, name/username/bio, user ID, photos & videos the user uploads, messages and
  other user content, device push token (when FCM is on), IP/diagnostics server-side. Confirm with the API's real
  retention (`/me/data-export`, `/me/delete` 14-day grace) and any third-party SDKs added later.
- UGC requirements (both stores): report, block and moderation mechanisms exist in-app (report reasons, block list);
  publish community guidelines and a contact/abuse address; moderation SLA in the review notes.

## 7. Account deletion (Apple 5.1.1(v), Google Play policy)

- In-app: Settings → delete account (`POST /me/delete`, 14-day grace period, cancel by logging in). Satisfies Apple.
- Google Play additionally requires a **web URL** where users can request deletion without the app: provide a page (and
  list it in the Data safety form) — not implemented yet.
- Make sure the deletion also covers uploaded media and messages as described in the privacy policy.

## 8. Submission checklist (both stores)

- [ ] Replace all identity placeholders (§1) and artwork (§5)
- [ ] Production API over HTTPS, `API_BASE_URL`/`SOCKET` defines set for the release build
- [ ] Privacy policy + terms + deletion page live; links configured on the API
- [ ] Feature flags reviewed in `GET /config`; verification/stories as intended
- [ ] Release builds signed and tested on real devices (Android low-end + iOS), incl. deep links, upload, RTL, offline
- [ ] Crash reporting / analytics decision (affects privacy labels)
- [ ] FCM/APNs verified end to end (or push UI hidden)
- [ ] Store listings: descriptions (en/ar), screenshots, age/content ratings, support contact, reviewer demo account
- [ ] Final pass: `dart format`, `flutter analyze`, `flutter test`, real-API smoke (`apps/mobile/README.md`)
