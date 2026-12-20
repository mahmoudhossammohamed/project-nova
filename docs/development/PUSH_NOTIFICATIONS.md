# Push notifications (mobile)

## Status — read this first

- `firebase_messaging` is **not** a dependency: it needs `google-services.json` / `GoogleService-Info.plist` and native
  Gradle/Xcode setup, which cannot be committed or verified here.
- Shipped: the `PushService` interface, `NoopPushService` (default), device registration
  (`POST /me/devices`, `DELETE /me/devices/:token`) through `PushRegistrar`, the permission banner
  (`PushPermissionBanner`) and the lifecycle wiring (`pushLifecycleProvider`, watched by `AppShell`).
- **FCM delivery has never been verified** (no credentials, no device). Treat the steps below as a guide, not as tested.
- In-app notifications work independently through the realtime socket (`notification:new`).

## Code map

`lib/features/push/push_service.dart`:

| Piece                 | Role                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `PushService`         | `permission()`, `requestPermission()`, `token()`, `tokenRefreshes`, `openedLocations` (router locations of tapped pushes) |
| `NoopPushService`     | default: permission `unsupported`, no token                                                                               |
| `pushServiceProvider` | override with the real implementation                                                                                     |
| `PushRegistrar`       | registers/unregisters the token with the backend                                                                          |

`AuthController.logout()` calls `PushRegistrar.unregister()` (`DELETE /me/devices/:token`) **before**
`POST /auth/logout`, while the access token is still valid; failures are swallowed so logout never blocks
(covered by `auth_controller_test`). Device `platform` must be one of the API enum values (`IOS|ANDROID|WEB`).
The real-API smoke test exercises register/delete of `/me/devices`. Android 13+ also needs the
`POST_NOTIFICATIONS` permission in `AndroidManifest.xml` once FCM is added (deliberately absent today).

## Adding FCM

1. Create a Firebase project; add Android (`com.example.nova` → your real id) and iOS apps.
2. Place `google-services.json` in `apps/mobile/android/app/` and `GoogleService-Info.plist` in
   `apps/mobile/ios/Runner/`. **Never commit them** (add to `.gitignore`; inject from CI secrets).
3. Add `firebase_core` and `firebase_messaging`, then follow FlutterFire setup (Android: `com.google.gms.google-services`
   Gradle plugin; iOS: Push Notifications + Background Modes capabilities, APNs key uploaded in Firebase).
4. Implement `FcmPushService implements PushService` (wrap `FirebaseMessaging.instance`; map
   `onTokenRefresh` to `tokenRefreshes`, `onMessageOpenedApp`/`getInitialMessage` to `openedLocations`) and override
   `pushServiceProvider` in `bootstrap`.
5. Route taps with the same mapping as in-app notifications (`notificationLocation`); the push `data` payload should
   carry `entityType`, `entityId` and the keys listed in `MOBILE_DEVELOPMENT.md` §13.
6. Test on real devices (foreground, background, terminated, token refresh, logout).
