import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/token_manager.dart';
import 'package:nova_app/features/auth/data/datasources/auth_remote_data_source.dart';
import 'package:nova_app/features/auth/domain/entities/auth_models.dart';
import 'package:nova_app/features/auth/domain/repositories/auth_repository.dart';
import 'package:nova_app/shared/models/me_view.dart';

/// [AuthRepository] over the REST API; persists tokens through [TokenManager].
class AuthRepositoryImpl implements AuthRepository {
  /// Creates the repository.
  AuthRepositoryImpl({
    required AuthRemoteDataSource remote,
    required TokenManager tokens,
  }) : _remote = remote,
       _tokens = tokens;

  final AuthRemoteDataSource _remote;
  final TokenManager _tokens;

  @override
  Future<MeView> login({
    required String identifier,
    required String password,
    String? deviceName,
  }) async {
    final response = await _remote.login(
      identifier: identifier,
      password: password,
      deviceName: deviceName,
    );
    await _tokens.save(response.tokens.toTokenPair());
    return response.user;
  }

  @override
  Future<MeView> register({
    required String email,
    required String username,
    required String password,
    String? displayName,
  }) async {
    final response = await _remote.register(
      email: email,
      username: username,
      password: password,
      displayName: displayName,
    );
    await _tokens.save(response.tokens.toTokenPair());
    return response.user;
  }

  @override
  Future<MeView?> restoreSession() async {
    if (await _tokens.read() == null) return null;
    try {
      return await _remote.me();
    } on UnauthorizedFailure {
      // The interceptor already tried to refresh; the session is dead.
      await _tokens.clear();
      return null;
    }
  }

  @override
  Future<MeView> fetchMe() => _remote.me();

  @override
  Future<void> logout() async {
    final tokens = await _tokens.read();
    try {
      if (tokens != null) {
        await _remote.logout(refreshToken: tokens.refreshToken);
      }
    } on AppFailure {
      // Signing out locally must always succeed (offline, expired, …).
    } finally {
      await _tokens.clear();
    }
  }

  @override
  Future<void> logoutAll() async {
    // Unlike a single-device logout this must reach the server: if it fails
    // (e.g. offline) the sessions are still valid elsewhere, so keep the local
    // session and let the caller report the failure.
    await _remote.logoutAll();
    await _tokens.clear();
  }

  @override
  Future<void> clearLocalSession() => _tokens.clear();

  @override
  Future<void> forgotPassword({required String email}) =>
      _remote.forgotPassword(email: email);

  @override
  Future<void> resetPassword({
    required String token,
    required String newPassword,
  }) => _remote.resetPassword(token: token, newPassword: newPassword);

  @override
  Future<void> verifyEmail({required String token}) =>
      _remote.verifyEmail(token: token);

  @override
  Future<void> resendVerification() => _remote.resendVerification();

  @override
  Future<UsernameAvailability> checkUsername(String username) =>
      _remote.usernameAvailable(username);

  @override
  Future<DateTime> deleteAccount({required String password}) =>
      _remote.deleteAccount(password: password);
}
