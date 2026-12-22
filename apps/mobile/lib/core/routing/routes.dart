/// Route paths and helpers. **Always** navigate with these constants
/// (`context.go(AppRoutes.login)`), never with string literals, so renames
/// and deep-link support stay in one place.
abstract final class AppRoutes {
  // ---- boot & auth (no session required) --------------------------------
  /// Shown while the stored session is restored.
  static const splash = '/splash';

  /// First-run introduction.
  static const onboarding = '/onboarding';

  /// Sign in. Query: `from` (location to open afterwards).
  static const login = '/login';

  /// Create an account.
  static const register = '/register';

  /// Request a reset e-mail.
  static const forgotPassword = '/forgot-password';

  /// Choose a new password. Query: `token` (from the e-mail link).
  static const resetPassword = '/reset-password';

  /// Confirm the e-mail address. Query: `token` (from the e-mail link);
  /// without a token it is the "check your inbox / resend" screen. `from`
  /// (internal location) is where "Continue" leads.
  static const verifyEmail = '/verify-email';

  /// Shown instead of the app for SUSPENDED/BANNED accounts.
  static const accountRestricted = '/account-restricted';

  /// "Page not found" – also the target of unsupported deep links.
  static const notFound = '/not-found';

  // ---- main shell (tabs) --------------------------------------------------
  /// Tab: video feed.
  static const home = '/home';

  /// Tab: search & discovery.
  static const discover = '/discover';

  /// Tab: conversations & notifications.
  static const inbox = '/inbox';

  /// Tab: own profile.
  static const profile = '/profile';

  // ---- full-screen routes above the shell ---------------------------------
  /// Create/upload flow (modal, returns to the previous tab).
  static const create = '/create';

  /// Server drafts list (child of [create]).
  static const createDrafts = '/create/drafts';

  /// Pattern of the draft editor.
  static const createDraftPattern = '/create/drafts/:id';

  /// Location of the draft editor for video [id].
  static String createDraft(String id) =>
      '/create/drafts/${Uri.encodeComponent(id)}';

  /// Settings.
  static const settings = '/settings';

  /// Delete-account flow (child of [settings]).
  static const deleteAccount = '/settings/delete-account';

  /// Debug-only component gallery (child of [settings]).
  static const designGallery = '/settings/design-gallery';

  // ---- inbox, chat, notifications, stories ----------------------------------
  /// Notifications list (opened from the Inbox top bar).
  static const notifications = '/notifications';

  /// Pattern of a conversation.
  static const chatPattern = '/chat/:id';

  /// Pattern that opens (creating it when needed) the conversation with a
  /// user; replaces itself with [chatPattern]. Used by profile "Message".
  static const chatWithUserPattern = '/chat/with/:userId';

  /// Location of the conversation [id].
  static String chat(String id) => '/chat/${Uri.encodeComponent(id)}';

  /// Location that opens the conversation with the user [userId].
  static String chatWithUser(String userId) =>
      '/chat/with/${Uri.encodeComponent(userId)}';

  /// Pattern of the story viewer, starting at the stories of a user.
  static const storyViewerPattern = '/stories/view/:userId';

  /// Location of the story viewer for the stories of [userId].
  static String storyViewer(String userId) =>
      '/stories/view/${Uri.encodeComponent(userId)}';

  /// Create a story (full screen).
  static const storyCreate = '/stories/new';

  // ---- discovery & search ---------------------------------------------------
  /// Unified search.
  static const search = '/search';

  /// Trending videos grid.
  static const trendingVideos = '/discover/trending';

  /// Popular creators list.
  static const popularCreators = '/discover/creators';

  /// "People you may know" list.
  static const suggestedUsers = '/discover/suggested';

  /// Pattern for a category's videos.
  static const categoryPattern = '/discover/categories/:slug';

  /// Pattern for a hashtag page (videos using `#tag`).
  static const hashtagPattern = '/hashtags/:tag';

  /// Location of the category [slug].
  static String category(String slug) =>
      '/discover/categories/${Uri.encodeComponent(slug)}';

  /// Location of the hashtag page for [tag] (without the leading `#`).
  static String hashtag(String tag) =>
      '/hashtags/${Uri.encodeComponent(tag.startsWith('#') ? tag.substring(1) : tag)}';

  // ---- profile, projects, analytics ------------------------------------------
  /// Edit the own profile.
  static const editProfile = '/profile/edit';

  /// Incoming follow requests (private accounts).
  static const followRequests = '/profile/follow-requests';

  /// Own saved videos.
  static const savedVideos = '/profile/saved';

  /// Own liked videos.
  static const likedVideos = '/profile/liked';

  /// Manage portfolio links.
  static const portfolioLinks = '/profile/portfolio-links';

  /// Create a project.
  static const projectNew = '/projects/new';

  /// Pattern for editing a project.
  static const projectEditPattern = '/p/:id/edit';

  /// Creator analytics.
  static const analytics = '/analytics';

  /// Pattern for a user's followers list.
  static const userFollowersPattern = '/u/:username/followers';

  /// Pattern for a user's following list.
  static const userFollowingPattern = '/u/:username/following';

  /// Followers of [username].
  static String userFollowers(String username) => '${user(username)}/followers';

  /// Accounts [username] follows.
  static String userFollowing(String username) => '${user(username)}/following';

  /// Edit form of the project [id].
  static String projectEdit(String id) => '${project(id)}/edit';

  // ---- settings sub-pages ----------------------------------------------------
  /// Privacy settings.
  static const settingsPrivacy = '/settings/privacy';

  /// Password, sessions and e-mail.
  static const settingsSecurity = '/settings/security';

  /// Change password.
  static const changePassword = '/settings/security/password';

  /// Change e-mail.
  static const changeEmail = '/settings/security/email';

  /// Active sessions.
  static const sessions = '/settings/security/sessions';

  /// Two-step verification status (child of [settingsSecurity]).
  static const mfaSettings = '/settings/security/mfa';

  /// Authenticator enrolment: key, confirmation code, recovery codes.
  static const mfaSetup = '/settings/security/mfa/setup';

  /// Turn two-step verification off (password + code).
  static const mfaDisable = '/settings/security/mfa/disable';

  /// Replace the recovery codes (password + code).
  static const mfaRecoveryCodes = '/settings/security/mfa/recovery-codes';

  /// Phone number verification.
  static const phoneSettings = '/settings/security/phone';

  /// Notification preferences.
  static const settingsNotifications = '/settings/notifications';

  /// Blocked accounts.
  static const blockedUsers = '/settings/blocked';

  /// Data saver, autoplay, analytics, export.
  static const settingsData = '/settings/data';

  /// Verification request (feature-flagged).
  static const verification = '/settings/verification';

  // ---- deep-link targets ---------------------------------------------------
  /// Pattern for a public profile.
  static const userPattern = '/u/:username';

  /// Pattern for a video.
  static const videoPattern = '/v/:id';

  /// Pattern for a project.
  static const projectPattern = '/p/:id';

  /// Location of the profile of [username].
  static String user(String username) => '/u/${Uri.encodeComponent(username)}';

  /// Location of the video [id].
  static String video(String id) => '/v/${Uri.encodeComponent(id)}';

  /// Location of the project [id].
  static String project(String id) => '/p/${Uri.encodeComponent(id)}';

  /// `path?from=…` with [from] percent-encoded; plain [path] when null/empty.
  static String withReturn(String path, String? from) =>
      from == null || from.isEmpty
      ? path
      : Uri(path: path, queryParameters: {'from': from}).toString();

  /// `/login?from=…`.
  static String loginWithReturn(String? from) => withReturn(login, from);

  /// `/reset-password?token=…`.
  static String resetPasswordWithToken(String token) =>
      Uri(path: resetPassword, queryParameters: {'token': token}).toString();

  /// `/verify-email?token=…`.
  static String verifyEmailWithToken(String token) =>
      Uri(path: verifyEmail, queryParameters: {'token': token}).toString();

  /// Routes that may be opened without a session.
  static const publicPaths = {
    onboarding,
    login,
    register,
    forgotPassword,
    resetPassword,
    verifyEmail,
    notFound,
  };

  /// Entry screens a signed-in user is bounced away from.
  static const guestOnlyPaths = {
    splash,
    onboarding,
    login,
    register,
    forgotPassword,
  };

  /// Accepts only app-internal locations (`/…`, not `//host`, no scheme) –
  /// used to validate the `from` query so it can never become an open
  /// redirect.
  static bool isSafeInternalLocation(String? location) {
    if (location == null || location.isEmpty) return false;
    if (!location.startsWith('/') || location.startsWith('//')) return false;
    if (location.contains('\\')) return false;
    final uri = Uri.tryParse(location);
    return uri != null && !uri.hasScheme && !uri.hasAuthority;
  }
}
