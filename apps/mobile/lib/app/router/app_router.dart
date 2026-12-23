import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/app/router/app_shell.dart';
import 'package:nova_app/app/router/auth_redirect.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/performance/app_timings.dart';
import 'package:nova_app/core/routing/deep_link_mapper.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/features/analytics/presentation/screens/analytics_screen.dart';
import 'package:nova_app/features/auth/domain/entities/auth_state.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/auth/presentation/screens/account_restricted_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/delete_account_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/forgot_password_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/login_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/register_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/reset_password_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/splash_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/verify_email_screen.dart';
import 'package:nova_app/features/chat/presentation/screens/chat_screen.dart';
import 'package:nova_app/features/chat/presentation/screens/chat_with_user_screen.dart';
import 'package:nova_app/features/design_gallery/presentation/screens/design_gallery_screen.dart';
import 'package:nova_app/features/discover/presentation/screens/discover_lists_screens.dart';
import 'package:nova_app/features/discover/presentation/screens/discover_screen.dart';
import 'package:nova_app/features/inbox/presentation/screens/inbox_screen.dart';
import 'package:nova_app/features/not_found/presentation/screens/not_found_screen.dart';
import 'package:nova_app/features/notifications/presentation/screens/notifications_screen.dart';
import 'package:nova_app/features/onboarding/presentation/onboarding_controller.dart';
import 'package:nova_app/features/onboarding/presentation/onboarding_screen.dart';
import 'package:nova_app/features/profile/presentation/profile_providers.dart';
import 'package:nova_app/features/profile/presentation/screens/edit_profile_screen.dart';
import 'package:nova_app/features/profile/presentation/screens/follow_screens.dart';
import 'package:nova_app/features/profile/presentation/screens/profile_screen.dart';
import 'package:nova_app/features/projects/presentation/screens/portfolio_links_screen.dart';
import 'package:nova_app/features/projects/presentation/screens/project_detail_screen.dart';
import 'package:nova_app/features/projects/presentation/screens/project_form_screen.dart';
import 'package:nova_app/features/search/presentation/screens/search_screen.dart';
import 'package:nova_app/features/security/presentation/screens/mfa_reauth_screen.dart';
import 'package:nova_app/features/security/presentation/screens/mfa_settings_screen.dart';
import 'package:nova_app/features/security/presentation/screens/mfa_setup_screen.dart';
import 'package:nova_app/features/security/presentation/screens/phone_settings_screen.dart';
import 'package:nova_app/features/settings/presentation/screens/settings_screen.dart';
import 'package:nova_app/features/settings/presentation/screens/settings_sub_screens.dart';
import 'package:nova_app/features/stories/presentation/screens/create_story_screen.dart';
import 'package:nova_app/features/stories/presentation/screens/story_viewer_screen.dart';
import 'package:nova_app/features/video_create/presentation/screens/create_screen.dart';
import 'package:nova_app/features/video_create/presentation/screens/draft_edit_screen.dart';
import 'package:nova_app/features/video_create/presentation/screens/drafts_screen.dart';
import 'package:nova_app/features/video_feed/presentation/screens/home_screen.dart';
import 'package:nova_app/features/video_feed/presentation/screens/video_viewer_screen.dart';
import 'package:nova_app/shared/video/feed_source.dart';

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
        builder: (context, state) => VerifyEmailScreen(
          token: state.uri.queryParameters['token'],
          from: state.uri.queryParameters['from'],
        ),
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
        routes: [
          GoRoute(
            path: 'drafts',
            builder: (context, state) => const DraftsScreen(),
            routes: [
              GoRoute(
                path: ':id',
                builder: (context, state) =>
                    DraftEditScreen(videoId: state.pathParameters['id']!),
              ),
            ],
          ),
        ],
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
        path: AppRoutes.chatWithUserPattern,
        builder: (context, state) =>
            ChatWithUserScreen(userId: state.pathParameters['userId'] ?? ''),
      ),
      GoRoute(
        path: AppRoutes.chatPattern,
        builder: (context, state) =>
            ChatScreen(conversationId: state.pathParameters['id'] ?? ''),
      ),
      GoRoute(
        path: AppRoutes.notifications,
        builder: (context, state) => const NotificationsScreen(),
      ),
      // Stories: only reachable through the flag-gated `StoriesTray`.
      GoRoute(
        path: AppRoutes.storyCreate,
        builder: (context, state) => const CreateStoryScreen(),
      ),
      GoRoute(
        path: AppRoutes.storyViewerPattern,
        builder: (context, state) =>
            StoryViewerScreen(userId: state.pathParameters['userId'] ?? ''),
      ),
      GoRoute(
        path: AppRoutes.userPattern,
        builder: (context, state) =>
            ProfileScreen(username: state.pathParameters['username']),
      ),
      GoRoute(
        path: AppRoutes.userFollowersPattern,
        builder: (context, state) => FollowListScreen(
          username: state.pathParameters['username'] ?? '',
          followers: true,
        ),
      ),
      GoRoute(
        path: AppRoutes.userFollowingPattern,
        builder: (context, state) => FollowListScreen(
          username: state.pathParameters['username'] ?? '',
          followers: false,
        ),
      ),
      GoRoute(
        path: AppRoutes.videoPattern,
        builder: (context, state) => VideoViewerScreen(
          videoId: state.pathParameters['id'] ?? '',
          list: state.extra is VideoListSource
              ? state.extra! as VideoListSource
              : null,
        ),
      ),
      GoRoute(
        path: AppRoutes.projectEditPattern,
        builder: (context, state) =>
            ProjectFormScreen(projectId: state.pathParameters['id']),
      ),
      GoRoute(
        path: AppRoutes.projectPattern,
        builder: (context, state) =>
            ProjectDetailScreen(projectId: state.pathParameters['id'] ?? ''),
      ),
      GoRoute(
        path: AppRoutes.projectNew,
        builder: (context, state) => const ProjectFormScreen(),
      ),
      GoRoute(
        path: AppRoutes.search,
        builder: (context, state) =>
            SearchScreen(initialQuery: state.uri.queryParameters['q']),
      ),
      GoRoute(
        path: AppRoutes.trendingVideos,
        builder: (context, state) => const TrendingVideosScreen(),
      ),
      GoRoute(
        path: AppRoutes.popularCreators,
        builder: (context, state) => const PopularCreatorsScreen(),
      ),
      GoRoute(
        path: AppRoutes.suggestedUsers,
        builder: (context, state) => const SuggestedUsersScreen(),
      ),
      GoRoute(
        path: AppRoutes.categoryPattern,
        builder: (context, state) =>
            CategoryScreen(slug: state.pathParameters['slug'] ?? ''),
      ),
      GoRoute(
        path: AppRoutes.hashtagPattern,
        builder: (context, state) =>
            HashtagScreen(tag: state.pathParameters['tag'] ?? ''),
      ),
      GoRoute(
        path: AppRoutes.editProfile,
        builder: (context, state) => const EditProfileScreen(),
      ),
      GoRoute(
        path: AppRoutes.followRequests,
        builder: (context, state) => const FollowRequestsScreen(),
      ),
      GoRoute(
        path: AppRoutes.savedVideos,
        builder: (context, state) => VideoGridScreen(
          title: context.l10n.profileSaved,
          endpoint: ProfileEndpoints.saved,
          emptyTitle: context.l10n.profileNoVideosOwn,
        ),
      ),
      GoRoute(
        path: AppRoutes.likedVideos,
        builder: (context, state) => VideoGridScreen(
          title: context.l10n.profileLiked,
          endpoint: ProfileEndpoints.liked,
          emptyTitle: context.l10n.profileNoVideosOwn,
        ),
      ),
      GoRoute(
        path: AppRoutes.portfolioLinks,
        builder: (context, state) => const PortfolioLinksScreen(),
      ),
      GoRoute(
        path: AppRoutes.analytics,
        builder: (context, state) => const AnalyticsScreen(),
      ),
      GoRoute(
        path: AppRoutes.settingsPrivacy,
        builder: (context, state) => const PrivacySettingsScreen(),
      ),
      GoRoute(
        path: AppRoutes.settingsSecurity,
        builder: (context, state) => const SecuritySettingsScreen(),
      ),
      GoRoute(
        path: AppRoutes.changePassword,
        builder: (context, state) => const ChangePasswordScreen(),
      ),
      GoRoute(
        path: AppRoutes.changeEmail,
        builder: (context, state) => const ChangeEmailScreen(),
      ),
      GoRoute(
        path: AppRoutes.sessions,
        builder: (context, state) => const SessionsScreen(),
      ),
      GoRoute(
        path: AppRoutes.mfaSettings,
        builder: (context, state) => const MfaSettingsScreen(),
      ),
      GoRoute(
        path: AppRoutes.mfaSetup,
        builder: (context, state) => const MfaSetupScreen(),
      ),
      GoRoute(
        path: AppRoutes.mfaDisable,
        builder: (context, state) =>
            const MfaReauthScreen(action: MfaReauthAction.disable),
      ),
      GoRoute(
        path: AppRoutes.mfaRecoveryCodes,
        builder: (context, state) =>
            const MfaReauthScreen(action: MfaReauthAction.regenerate),
      ),
      GoRoute(
        path: AppRoutes.phoneSettings,
        builder: (context, state) => const PhoneSettingsScreen(),
      ),
      GoRoute(
        path: AppRoutes.settingsNotifications,
        builder: (context, state) => const NotificationPrefsScreen(),
      ),
      GoRoute(
        path: AppRoutes.blockedUsers,
        builder: (context, state) => const BlockedUsersScreen(),
      ),
      GoRoute(
        path: AppRoutes.settingsData,
        builder: (context, state) => const DataSettingsScreen(),
      ),
      GoRoute(
        path: AppRoutes.verification,
        builder: (context, state) => const VerificationScreen(),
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

  final timings = ref.read(appTimingsProvider);
  void onFirstScreen() {
    final path = router.routerDelegate.currentConfiguration.uri.path;
    if (path.isEmpty || path == AppRoutes.splash) return;
    router.routerDelegate.removeListener(onFirstScreen);
    final saved = switch (ref.read(authStateProvider)) {
      AuthAuthenticated(confirmed: false) => true,
      _ => false,
    };
    // Counted once the frame showing it has been drawn.
    SchedulerBinding.instance.addPostFrameCallback(
      (_) => timings.firstScreen(path, savedSession: saved),
    );
  }

  router.routerDelegate.addListener(onFirstScreen);

  ref.onDispose(() {
    router.dispose();
    refresh.dispose();
  });
  return router;
});
