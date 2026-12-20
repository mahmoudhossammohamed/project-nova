import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nova_app/app/router/app_shell.dart';
import 'package:nova_app/app/router/auth_redirect.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/routing/deep_link_mapper.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/auth/presentation/screens/account_restricted_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/delete_account_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/forgot_password_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/login_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/register_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/reset_password_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/splash_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/verify_email_screen.dart';
import 'package:nova_app/features/create/presentation/screens/create_screen.dart';
import 'package:nova_app/features/deep_links/presentation/screens/deep_link_placeholder_screen.dart';
import 'package:nova_app/features/design_gallery/presentation/screens/design_gallery_screen.dart';
import 'package:nova_app/features/discover/presentation/screens/discover_screen.dart';
import 'package:nova_app/features/home/presentation/screens/home_screen.dart';
import 'package:nova_app/features/inbox/presentation/screens/inbox_screen.dart';
import 'package:nova_app/features/not_found/presentation/screens/not_found_screen.dart';
import 'package:nova_app/features/onboarding/presentation/onboarding_controller.dart';
import 'package:nova_app/features/onboarding/presentation/onboarding_screen.dart';
import 'package:nova_app/features/profile/presentation/screens/profile_screen.dart';
import 'package:nova_app/features/settings/presentation/screens/settings_screen.dart';

/// The application [GoRouter].
///
/// * Re-evaluates the guard whenever the auth state or the onboarding flag
///   changes (`refreshListenable`), so sign-in/out/expiry navigate by
///   themselves – screens never call `context.go` after authenticating.
/// * Maps external links (custom scheme / web URLs) to in-app locations
///   before the guard runs ([DeepLinkMapper]).
/// * Tabs live in a `StatefulShellRoute.indexedStack` ([AppShell]); everything
///   else (settings, Create, deep-link targets, auth screens) is a root route
///   above it.
///
/// New feature routes: add the path to `AppRoutes`, register the `GoRoute`
/// here (inside a shell branch for tab content, at the top level for
/// full-screen routes) and keep the guard rules in `resolveAuthRedirect`.
final routerProvider = Provider<GoRouter>((ref) {
  final rootKey = GlobalKey<NavigatorState>(debugLabel: 'root');
  final refresh = ValueNotifier<int>(0);
  void bump() => refresh.value++;
  ref
    ..listen(authStateProvider, (_, _) => bump())
    ..listen(onboardingSeenProvider, (_, _) => bump());

  final mapper = DeepLinkMapper(
    scheme: ref.read(appConfigProvider).deepLinkScheme,
  );

  final router = GoRouter(
    navigatorKey: rootKey,
    initialLocation: AppRoutes.splash,
    refreshListenable: refresh,
    redirect: (context, state) {
      var uri = state.uri;
      String? mapped;
      if (mapper.isExternal(uri)) {
        mapped = mapper.map(uri) ?? AppRoutes.notFound;
        uri = Uri.parse(mapped);
      }
      return resolveAuthRedirect(
            auth: ref.read(authStateProvider),
            uri: uri,
            onboardingSeen: ref.read(onboardingSeenProvider),
          ) ??
          mapped;
    },
    errorBuilder: (context, state) => const NotFoundScreen(),
    routes: [
      GoRoute(
        path: AppRoutes.splash,
        builder: (context, state) => const SplashScreen(),
      ),
      GoRoute(
        path: AppRoutes.onboarding,
        builder: (context, state) => const OnboardingScreen(),
      ),
      GoRoute(
        path: AppRoutes.login,
        builder: (context, state) =>
            LoginScreen(from: state.uri.queryParameters['from']),
      ),
      GoRoute(
        path: AppRoutes.register,
        builder: (context, state) => const RegisterScreen(),
      ),
      GoRoute(
        path: AppRoutes.forgotPassword,
        builder: (context, state) => const ForgotPasswordScreen(),
      ),
      GoRoute(
        path: AppRoutes.resetPassword,
        builder: (context, state) =>
            ResetPasswordScreen(token: state.uri.queryParameters['token']),
      ),
      GoRoute(
        path: AppRoutes.verifyEmail,
        builder: (context, state) =>
            VerifyEmailScreen(token: state.uri.queryParameters['token']),
      ),
      GoRoute(
        path: AppRoutes.accountRestricted,
        builder: (context, state) => const AccountRestrictedScreen(),
      ),
      GoRoute(
        path: AppRoutes.notFound,
        builder: (context, state) => const NotFoundScreen(),
      ),
      GoRoute(
        path: AppRoutes.create,
        pageBuilder: (context, state) => MaterialPage<void>(
          key: state.pageKey,
          fullscreenDialog: true,
          child: const CreateScreen(),
        ),
      ),
      GoRoute(
        path: AppRoutes.settings,
        builder: (context, state) => const SettingsScreen(),
      ),
      GoRoute(
        path: AppRoutes.deleteAccount,
        builder: (context, state) => const DeleteAccountScreen(),
      ),
      if (kDebugMode)
        GoRoute(
          path: AppRoutes.designGallery,
          builder: (context, state) => const DesignGalleryScreen(),
        ),
      GoRoute(
        path: AppRoutes.userPattern,
        builder: (context, state) => DeepLinkPlaceholderScreen(
          reference: '@${state.pathParameters['username']}',
        ),
      ),
      GoRoute(
        path: AppRoutes.videoPattern,
        builder: (context, state) => DeepLinkPlaceholderScreen(
          reference: state.pathParameters['id'] ?? '',
        ),
      ),
      GoRoute(
        path: AppRoutes.projectPattern,
        builder: (context, state) => DeepLinkPlaceholderScreen(
          reference: state.pathParameters['id'] ?? '',
        ),
      ),
      StatefulShellRoute.indexedStack(
        builder: (context, state, navigationShell) =>
            AppShell(navigationShell: navigationShell),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutes.home,
                builder: (context, state) => const HomeScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutes.discover,
                builder: (context, state) => const DiscoverScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutes.inbox,
                builder: (context, state) => const InboxScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: AppRoutes.profile,
                builder: (context, state) => const ProfileScreen(),
              ),
            ],
          ),
        ],
      ),
    ],
  );

  ref.onDispose(() {
    router.dispose();
    refresh.dispose();
  });
  return router;
});
