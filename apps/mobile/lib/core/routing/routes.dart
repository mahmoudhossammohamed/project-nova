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
  /// without a token it is the "check your inbox / resend" screen.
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

  /// Settings.
  static const settings = '/settings';

  /// Delete-account flow (child of [settings]).
  static const deleteAccount = '/settings/delete-account';

  /// Debug-only component gallery (child of [settings]).
  static const designGallery = '/settings/design-gallery';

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
