import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/features/security/domain/security_models.dart';
import 'package:nova_app/shared/models/reauth.dart';

/// Two-step verification (TOTP) and phone verification
/// (`/auth/mfa*`, `/auth/phone*`). Every method throws an `AppFailure`.
///
/// Secrets (setup key, recovery codes, codes, passwords) only pass through
/// here in memory; nothing is cached, persisted or logged.
class SecurityRepository {
  /// Creates the repository.
  SecurityRepository(this._api);

  final ApiClient _api;

  /// Request a code from the current inbox, never the proposed address.
  Future<void> requestEmailCode({required String action}) async {
    await _api.post('/me/reauth/email-code', data: {'action': action});
  }

  /// `GET /auth/mfa`.
  Future<MfaStatus> mfaStatus() async =>
      parseJson(await _api.get('/auth/mfa'), MfaStatus.fromJson);

  /// `POST /auth/mfa/setup`: starts enrolment (replacing an unconfirmed one).
  /// `409 MFA_ALREADY_ENABLED` when it is already on.
  Future<MfaSetup> beginMfaSetup() async =>
      parseJson(await _api.post('/auth/mfa/setup'), MfaSetup.fromJson);

  /// `POST /auth/mfa/enable`: confirms [code] and returns the recovery codes
  /// (shown once; the server keeps only their hashes).
  Future<List<String>> enableMfa({required String code}) async =>
      _codes(await _api.post('/auth/mfa/enable', data: {'code': code.trim()}));

  /// `POST /auth/mfa/disable` (204). [reauth] needs the password (when the
  /// account has one) and an authenticator or recovery code.
  Future<void> disableMfa(Reauth reauth) async {
    await _api.post('/auth/mfa/disable', data: reauth.toJson());
  }

  /// `POST /auth/mfa/recovery-codes`: replaces all recovery codes.
  Future<List<String>> regenerateRecoveryCodes(Reauth reauth) async => _codes(
    await _api.post('/auth/mfa/recovery-codes', data: reauth.toJson()),
  );

  /// `POST /auth/phone/request` (202). `404 FEATURE_DISABLED` when the server
  /// has no SMS provider; `429` when asked again too fast.
  Future<PhoneCodeRequest> requestPhoneCode({required String phone}) async =>
      parseJson(
        await _api.post('/auth/phone/request', data: {'phone': phone}),
        PhoneCodeRequest.fromJson,
      );

  /// `POST /auth/phone/verify` (204).
  Future<void> verifyPhone({required String code}) async {
    await _api.post('/auth/phone/verify', data: {'code': code.trim()});
  }

  /// `DELETE /auth/phone` (204). [password] may be empty for accounts
  /// without one.
  Future<void> removePhone({String? password}) async {
    await _api.delete('/auth/phone', data: Reauth(password: password).toJson());
  }

  List<String> _codes(Object? body) => parseJson(body, (json) {
    final raw = json['recoveryCodes'];
    if (raw is! List) throw const FormatException('recoveryCodes missing');
    return [for (final code in raw) code as String];
  });
}

/// The security repository (override in tests).
final securityRepositoryProvider = Provider<SecurityRepository>(
  (ref) => SecurityRepository(ref.watch(apiClientProvider)),
);
