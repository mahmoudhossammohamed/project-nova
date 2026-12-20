import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/features/auth/domain/entities/auth_state.dart';

/// The router's authentication guard as a **pure function** (no Riverpod, no
/// BuildContext) so every rule is unit-tested in `auth_redirect_test.dart`.
///
/// Returns the location to redirect to, or `null` to stay on [uri].
///
/// | Auth state       | Behaviour                                                       |
/// | ---------------- | --------------------------------------------------------------- |
/// | unknown          | everything → `/splash?from=<target>` (session is being restored) |
/// | unauthenticated  | first run → `/onboarding`; public routes stay; the rest → `/login?from=<target>` |
/// | authenticated    | guest-only routes → `from` (if internal) or `/home`; restricted accounts → `/account-restricted` (they may also open delete-account, as the API allows `/me/delete*`) |
String? resolveAuthRedirect({
  required AuthState auth,
  required Uri uri,
  required bool onboardingSeen,
}) {
  final path = uri.path.isEmpty ? '/' : uri.path;
  final location = uri.toString();
  final isEntryPoint = path == '/' || AppRoutes.guestOnlyPaths.contains(path);
  // Where to continue after signing in: an explicit `from`, else the
  // requested location (unless it is itself an entry screen).
  final target =
      uri.queryParameters['from'] ?? (isEntryPoint ? null : location);

  switch (auth) {
    case AuthUnknown():
      if (path == AppRoutes.splash) return null;
      return _withFrom(AppRoutes.splash, isEntryPoint ? null : location);

    case AuthUnauthenticated():
      if (!onboardingSeen) {
        final isTokenLink =
            path == AppRoutes.resetPassword || path == AppRoutes.verifyEmail;
        if (path == AppRoutes.onboarding || isTokenLink) return null;
        return _withFrom(AppRoutes.onboarding, target);
      }
      if (path == '/' ||
          path == AppRoutes.splash ||
          path == AppRoutes.onboarding) {
        return _withFrom(AppRoutes.login, target);
      }
      if (AppRoutes.publicPaths.contains(path)) return null;
      return _withFrom(AppRoutes.login, location);

    case AuthAuthenticated(:final user):
      if (user.isRestricted) {
        final allowed =
            path == AppRoutes.accountRestricted ||
            path == AppRoutes.deleteAccount;
        return allowed ? null : AppRoutes.accountRestricted;
      }
      if (path == AppRoutes.accountRestricted) return AppRoutes.home;
      if (path == '/' || AppRoutes.guestOnlyPaths.contains(path)) {
        return _afterSignIn(uri.queryParameters['from']);
      }
      return null;
  }
}

String _afterSignIn(String? from) {
  if (!AppRoutes.isSafeInternalLocation(from)) return AppRoutes.home;
  final path = Uri.parse(from!).path;
  if (path == '/' || AppRoutes.guestOnlyPaths.contains(path)) {
    return AppRoutes.home;
  }
  return from;
}

String _withFrom(String path, String? from) => AppRoutes.withReturn(
  path,
  AppRoutes.isSafeInternalLocation(from) ? from : null,
);
