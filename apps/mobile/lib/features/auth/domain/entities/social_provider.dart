/// Social / OpenID Connect sign-in providers the API can accept an ID token
/// from (`GET /auth/oauth/providers`, `POST /auth/oauth/:provider`).
enum SocialProvider {
  /// Google Sign-In.
  google('google'),

  /// Sign in with Apple.
  apple('apple'),

  /// A generic OpenID Connect provider configured on the server.
  oidc('oidc');

  const SocialProvider(this.wireName);

  /// Path segment / JSON value used on the wire.
  final String wireName;

  /// Parses a wire value; `null` for providers this app version does not know
  /// (the list simply omits them instead of failing).
  static SocialProvider? tryParse(Object? value) {
    for (final provider in values) {
      if (provider.wireName == value) return provider;
    }
    return null;
  }
}
