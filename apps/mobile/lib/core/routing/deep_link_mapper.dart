import 'package:nova_app/core/routing/routes.dart';

/// Translates incoming links into in-app locations.
///
/// Supported shapes (all map to the same locations):
///
/// | Link                                   | Location                 |
/// | -------------------------------------- | ------------------------ |
/// | `https://<any host>/u/alice`           | `/u/alice`               |
/// | `nova://u/alice`                       | `/u/alice`               |
/// | `…/v/<id>`, `…/p/<id>`                 | `/v/<id>`, `/p/<id>`     |
/// | `…/reset-password?token=…`             | `/reset-password?token=…`|
/// | `…/verify-email?token=…`               | `/verify-email?token=…`  |
///
/// For custom-scheme links the URI *host* is the first path segment
/// (`nova://u/alice`), as there is no real host. Web links (`http`/`https`)
/// are matched by path only; which hosts reach the app is decided by the
/// OS-level association (Android App Links / iOS associated domains), not by
/// this class. Anything unrecognised yields `null`.
class DeepLinkMapper {
  /// Creates a mapper that accepts [scheme] as the custom scheme.
  const DeepLinkMapper({this.scheme = 'nova'});

  /// Custom URL scheme (`APP_DEEP_LINK_SCHEME`).
  final String scheme;

  /// Whether [uri] is an external link (has a scheme) rather than an
  /// in-app location.
  bool isExternal(Uri uri) => uri.hasScheme;

  /// The in-app location for [uri], or `null` when it is not supported.
  /// In-app locations (no scheme) are returned unchanged.
  String? map(Uri uri) {
    if (!uri.hasScheme) return uri.toString();

    final isWeb = uri.scheme == 'https' || uri.scheme == 'http';
    final isCustom = uri.scheme.toLowerCase() == scheme.toLowerCase();
    if (!isWeb && !isCustom) return null;

    final segments = <String>[
      if (isCustom && uri.host.isNotEmpty) uri.host,
      ...uri.pathSegments.where((s) => s.isNotEmpty),
    ];
    if (segments.isEmpty) return AppRoutes.home;

    final head = segments.first.toLowerCase();
    final token = uri.queryParameters['token'];
    switch ((head, segments.length)) {
      case ('u', 2):
        return AppRoutes.user(segments[1]);
      case ('v', 2):
        return AppRoutes.video(segments[1]);
      case ('p', 2):
        return AppRoutes.project(segments[1]);
      case ('reset-password', 1):
        return token == null || token.isEmpty
            ? AppRoutes.resetPassword
            : AppRoutes.resetPasswordWithToken(token);
      case ('verify-email', 1):
        return token == null || token.isEmpty
            ? AppRoutes.verifyEmail
            : AppRoutes.verifyEmailWithToken(token);
    }
    return null;
  }
}
