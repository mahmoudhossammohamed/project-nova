import 'dart:async';

import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/media/image_disk_cache.dart';
import 'package:nova_app/core/network/token_manager.dart';
import 'package:nova_app/core/storage/account_snapshot.dart';
import 'package:nova_app/features/auth/data/datasources/auth_remote_data_source.dart';
import 'package:nova_app/features/auth/domain/entities/auth_models.dart';
import 'package:nova_app/features/auth/domain/entities/social_provider.dart';
import 'package:nova_app/features/auth/domain/repositories/auth_repository.dart';
import 'package:nova_app/shared/models/me_view.dart';
import 'package:nova_app/shared/models/reauth.dart';

/// [AuthRepository] over the REST API; persists tokens through [TokenManager]
/// and the saved profile through [AccountSnapshot].
class AuthRepositoryImpl implements AuthRepository {
  /// Creates the repository.
  AuthRepositoryImpl({
    required this._remote,
    required this._tokens,
    required this._snapshot,
  });

  final AuthRemoteDataSource _remote;
  final TokenManager _tokens;
  final AccountSnapshot _snapshot;

  @override
  Future<MeView> login({
    required String identifier,
    required String password,
    String? deviceName,
    SecondFactor? secondFactor,
  }) async {
    final response = await _remote.login(
      identifier: identifier,
      password: password,
      deviceName: deviceName,
      secondFactor: secondFactor,
    );
    await _tokens.save(response.tokens.toTokenPair());
    return response.user;
  }

  @override
  Future<List<SocialProvider>> oauthProviders() => _remote.oauthProviders();

  @override
  Future<MeView> oauthLogin({
    required SocialProvider provider,
    required String idToken,
    String? nonce,
    String? deviceName,
    SecondFactor? secondFactor,
  }) async {
    final response = await _remote.oauthLogin(
      provider: provider,
      idToken: idToken,
      nonce: nonce,
      deviceName: deviceName,
      secondFactor: secondFactor,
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
    final generation = _tokens.generation;
    try {
      return await _remote.me();
    } on UnauthorizedFailure {
      // The interceptor already tried to refresh; the session is dead. Unless
      // it was replaced meanwhile: then the new one must survive.
      if (generation == _tokens.generation) await _tokens.clear();
      return null;
    }
  }

  @override
  Future<MeView?> savedUser() async {
    final account = (await _tokens.read())?.accountId;
    if (account == null) return null;
    await _snapshot.open(account);
    final json = _snapshot.read(AccountSnapshot.profile);
    if (json == null) return null;
    try {
      final user = MeView.fromJson(json);
      return user.id == account && _maySave(user) ? user : null;
    } on Object {
      return null; // saved by an incompatible app version
    }
  }

  @override
  Future<void> saveUser(MeView user) {
    if (!_maySave(user)) return _snapshot.clear();
    unawaited(_snapshot.open(user.id));
    final profile = user.profile;
    return _snapshot.write(
      user.id,
      AccountSnapshot.profile,
      user
          .copyWith(
            profile: profile.copyWith(
              avatarUrl: savableMediaUrl(profile.avatarUrl),
              coverUrl: savableMediaUrl(profile.coverUrl),
            ),
          )
          .toJson(),
    );
  }

  @override
  Future<void> clearSavedData() => _snapshot.clear();

  static bool _maySave(MeView user) => switch (user.status) {
    UserStatus.active ||
    UserStatus.pendingVerification ||
    UserStatus.restricted => true,
    UserStatus.suspended ||
    UserStatus.banned ||
    UserStatus.pendingDeletion ||
    UserStatus.deleted => false,
  };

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
  Future<DateTime> deleteAccount({
    String? password,
    SecondFactor? secondFactor,
    String? emailCode,
  }) => _remote.deleteAccount(
    reauth: Reauth(
      password: password,
      secondFactor: secondFactor,
      emailCode: emailCode,
    ),
  );
}
