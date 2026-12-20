import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/features/auth/domain/entities/auth_models.dart';
import 'package:nova_app/shared/models/me_view.dart';

/// HTTP calls of the auth module (`docs/api/API_CONTRACT.md` §3.1 / §3.2).
///
/// Token refresh is handled centrally by `TokenManager` and not repeated here.
class AuthRemoteDataSource {
  /// Creates the data source on top of [api].
  AuthRemoteDataSource(this._api);

  final ApiClient _api;

  /// `POST /auth/login`.
  Future<AuthResponse> login({
    required String identifier,
    required String password,
    String? deviceName,
  }) async => parseJson(
    await _api.post(
      '/auth/login',
      data: {
        'identifier': identifier,
        'password': password,
        'deviceName': ?deviceName,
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

  /// `POST /me/delete` → scheduled deletion time.
  Future<DateTime> deleteAccount({required String password}) async => parseJson(
    await _api.post('/me/delete', data: {'password': password}),
    (json) => DateTime.parse(json['deletionScheduledAt'] as String),
  );
}
