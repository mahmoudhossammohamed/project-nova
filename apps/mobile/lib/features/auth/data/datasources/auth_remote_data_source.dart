import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/features/auth/domain/entities/auth_models.dart';
import 'package:nova_app/features/auth/domain/entities/social_provider.dart';
import 'package:nova_app/shared/models/me_view.dart';
import 'package:nova_app/shared/models/reauth.dart';

/// HTTP calls of the auth module (`docs/api/API_CONTRACT.md` §3.1 / §3.2).
///
/// Token refresh is handled centrally by `TokenManager` and not repeated here.
class AuthRemoteDataSource {
  /// Creates the data source on top of [api].
  AuthRemoteDataSource(this._api);

  final ApiClient _api;

  /// `POST /auth/login`. An account with two-step verification answers
  /// `401 MFA_REQUIRED` until [secondFactor] is supplied.
  Future<AuthResponse> login({
    required String identifier,
    required String password,
    String? deviceName,
    SecondFactor? secondFactor,
  }) async => parseJson(
    await _api.post(
      '/auth/login',
      data: {
        'identifier': identifier,
        'password': password,
        'deviceName': ?deviceName,
        ...?secondFactor?.toJson(),
      },
      authenticated: false,
    ),
    AuthResponse.fromJson,
  );

  /// `GET /auth/oauth/providers`: the social providers enabled on the server
  /// (providers unknown to this app version are skipped).
  Future<List<SocialProvider>> oauthProviders() async {
    final body = asJsonObject(
      await _api.get('/auth/oauth/providers', authenticated: false),
    );
    final raw = body['providers'];
    return [
      if (raw is List)
        for (final value in raw) ?SocialProvider.tryParse(value),
    ];
  }

  /// `POST /auth/oauth/:provider`: signs in (or up) with an ID token the
  /// platform SDK obtained from the provider. Send the [nonce] that was
  /// given to the provider. Accounts with two-step verification answer
  /// `401 MFA_REQUIRED` until [secondFactor] is supplied.
  Future<AuthResponse> oauthLogin({
    required SocialProvider provider,
    required String idToken,
    String? nonce,
    String? deviceName,
    SecondFactor? secondFactor,
  }) async => parseJson(
    await _api.post(
      '/auth/oauth/${provider.wireName}',
      data: {
        'idToken': idToken,
        'nonce': ?nonce,
        'deviceName': ?deviceName,
        ...?secondFactor?.toJson(),
      },
      authenticated: false,
    ),
    AuthResponse.fromJson,
  );

  /// `POST /auth/register`.
  Future<AuthResponse> register({
    required String email,
    required String username,
    required String password,
    String? displayName,
  }) async => parseJson(
    await _api.post(
      '/auth/register',
      data: {
        'email': email,
        'username': username,
        'password': password,
        'displayName': ?displayName,
      },
      authenticated: false,
    ),
    AuthResponse.fromJson,
  );

  /// `POST /auth/logout`.
  Future<void> logout({required String refreshToken}) async {
    await _api.post('/auth/logout', data: {'refreshToken': refreshToken});
  }

  /// `POST /auth/logout-all`.
  Future<void> logoutAll() async {
    await _api.post('/auth/logout-all');
  }

  /// `POST /auth/forgot-password`.
  Future<void> forgotPassword({required String email}) async {
    await _api.post(
      '/auth/forgot-password',
      data: {'email': email},
      authenticated: false,
    );
  }

  /// `POST /auth/reset-password`.
  Future<void> resetPassword({
    required String token,
    required String newPassword,
  }) async {
    await _api.post(
      '/auth/reset-password',
      data: {'token': token, 'newPassword': newPassword},
      authenticated: false,
    );
  }

  /// `POST /auth/verify-email`.
  Future<void> verifyEmail({required String token}) async {
    await _api.post(
      '/auth/verify-email',
      data: {'token': token},
      authenticated: false,
    );
  }

  /// `POST /auth/resend-verification`.
  Future<void> resendVerification() async {
    await _api.post('/auth/resend-verification');
  }

  /// `GET /auth/username-available`.
  Future<UsernameAvailability> usernameAvailable(String username) async =>
      parseJson(
        await _api.get(
          '/auth/username-available',
          query: {'username': username},
          authenticated: false,
        ),
        UsernameAvailability.fromJson,
      );

  /// `GET /me`.
  Future<MeView> me() async =>
      parseJson(await _api.get('/me'), MeView.fromJson);

  /// `POST /me/delete` → scheduled deletion time. [reauth] carries the
  /// password (absent for social-only accounts) and an optional second factor.
  Future<DateTime> deleteAccount({required Reauth reauth}) async => parseJson(
    await _api.post('/me/delete', data: reauth.toJson()),
    (json) => DateTime.parse(json['deletionScheduledAt'] as String),
  );
}
