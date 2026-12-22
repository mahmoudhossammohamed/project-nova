import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/features/security/data/security_repository.dart';
import 'package:nova_app/features/security/domain/security_models.dart';

/// Two-step verification status (`GET /auth/mfa`); invalidate after changes.
final mfaStatusProvider = FutureProvider.autoDispose<MfaStatus>(
  (ref) => ref.watch(securityRepositoryProvider).mfaStatus(),
);

/// `false` once the server answered a phone call with `404 FEATURE_DISABLED`
/// (no SMS provider configured): the phone UI is hidden from then on.
final phoneVerificationAvailableProvider =
    NotifierProvider<PhoneVerificationAvailability, bool>(
      PhoneVerificationAvailability.new,
    );

class PhoneVerificationAvailability extends Notifier<bool> {
  @override
  bool build() => true;

  void markUnavailable() => state = false;
}
