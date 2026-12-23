import 'dart:async';
import 'dart:math';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/legacy.dart';
import 'package:nova_app/core/connectivity/connectivity_service.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/errors/crash_reporter.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/network/token_manager.dart';
import 'package:nova_app/features/auth/auth_providers.dart';
import 'package:nova_app/features/auth/domain/entities/auth_state.dart';
import 'package:nova_app/features/auth/domain/entities/social_provider.dart';
import 'package:nova_app/features/auth/domain/repositories/auth_repository.dart';
import 'package:nova_app/features/push/push_service.dart';
import 'package:nova_app/shared/models/me_view.dart';
import 'package:nova_app/shared/models/reauth.dart';

/// Owns the app-wide [AuthState]: session restore at startup, login/logout,
/// reaction to session expiry and restricted accounts.
///
/// **Instant start:** with a saved profile the state is authenticated at once
/// (`confirmed: false`) and `GET /me` follows in the background, retried while
/// the server can't be reached. A revoked session signs out and a suspended or
/// banned account is blocked, exactly as when the answer is awaited. Without a
/// saved profile the async value is *loading* while the stored session is
/// restored and an *error* (an `AppFailure`) when the server could not be
/// reached – the splash screen then offers a retry (`ref.invalidate`).
///
/// Mutating methods throw an `AppFailure` and leave the state untouched on
/// failure, so forms can show errors without the router reacting.
class AuthController extends AsyncNotifier<AuthState> {
  AuthRepository get _repository => ref.read(authRepositoryProvider);

  /// Seconds between attempts to confirm a saved session.
  static const _retryDelays = [2, 5, 15, 30, 60];

  /// Bumped on sign-out, so a late answer for that session is dropped.
  int _session = 0;
  int _attempts = 0;
  bool _confirming = false;
  Timer? _retry;

  @override
  Future<AuthState> build() async {
    final subscription = ref
        .watch(tokenManagerProvider)
        .events
        .listen(_onSessionEvent);
    ref
      ..onDispose(subscription.cancel)
      ..onDispose(() => _retry?.cancel());
    _attempts = 0;
    _confirming = false;

    final saved = await _repository.savedUser();
    if (saved != null && ref.mounted) {
      _identify(saved);
      ref.listen(isOnlineProvider, (previous, next) {
        if (previous?.value == false && next.value == true) {
          unawaited(_confirm());
        }
      });
      // A timer, so the saved state is applied before the server's answer.
      _retry = Timer(Duration.zero, () => unawaited(_confirm()));
      return AuthAuthenticated(saved, confirmed: false);
    }

    final user = await _repository.restoreSession();
    if (ref.mounted) {
      _identify(user);
      unawaited(
        user == null
            ? _repository.clearSavedData()
            : _repository.saveUser(user),
      );
    }
    return user == null ? const AuthUnauthenticated() : AuthAuthenticated(user);
  }

  /// The signed-in user, if any.
  MeView? get currentUser => switch (state.value) {
    AuthAuthenticated(:final user) => user,
    _ => null,
  };

  /// Signs in with email or username. Throws an `UnauthorizedFailure` with
  /// code `MFA_REQUIRED` when the account has two-step verification and no
  /// [secondFactor] was given (nothing is stored in that case).
  Future<void> login({
    required String identifier,
    required String password,
    SecondFactor? secondFactor,
  }) async {
    final user = await _repository.login(
      identifier: identifier.trim(),
      password: password,
      secondFactor: secondFactor,
    );
    if (ref.mounted) _setUser(user);
  }

  /// Signs in with a social/OIDC ID token (data layer for a future UI; the
  /// app ships no provider SDK yet). Throws `MFA_REQUIRED` like [login].
  Future<void> loginWithSocial({
    required SocialProvider provider,
    required String idToken,
    String? nonce,
    SecondFactor? secondFactor,
  }) async {
    final user = await _repository.oauthLogin(
      provider: provider,
      idToken: idToken,
      nonce: nonce,
      secondFactor: secondFactor,
    );
    if (ref.mounted) _setUser(user);
  }

  /// Creates an account and signs in.
  Future<void> register({
    required String email,
    required String username,
    required String password,
    String? displayName,
  }) async {
    final user = await _repository.register(
      email: email.trim().toLowerCase(),
      username: username.trim().toLowerCase(),
      password: password,
      displayName: displayName?.trim().isEmpty ?? true
          ? null
          : displayName!.trim(),
    );
    if (!ref.mounted) return;
    ref.read(freshRegistrationProvider.notifier).state = true;
    _setUser(user);
  }

  /// Signs out of this device.
  Future<void> logout() async {
    final repository = _repository;
    await ref.read(pushRegistrarProvider).unregister();
    await repository.logout();
    if (ref.mounted) _signedOut();
  }

  /// Signs out of every device.
  Future<void> logoutAll() async {
    final repository = _repository;
    await ref.read(pushRegistrarProvider).unregister();
    await repository.logoutAll();
    if (ref.mounted) _signedOut();
  }

  /// Re-fetches `GET /me` (pull-to-refresh, after verifying the email, …).
  Future<void> refreshMe() async {
    final session = _session;
    final user = await _repository.fetchMe();
    // Dropped if signed out meanwhile: it may belong to a previous account.
    if (ref.mounted &&
        session == _session &&
        state.value is AuthAuthenticated) {
      _setUser(user);
    }
  }

  /// Schedules account deletion, then signs out locally. Returns the date
  /// the account will be purged unless the user signs in again before.
  ///
  /// [password] may be empty for accounts without one (social sign-in);
  /// [secondFactor] is needed when two-step verification is on.
  Future<DateTime> deleteAccount({
    String? password,
    SecondFactor? secondFactor,
    String? emailCode,
  }) async {
    final repository = _repository;
    final scheduledAt = await repository.deleteAccount(
      password: password,
      secondFactor: secondFactor,
      emailCode: emailCode,
    );
    await repository.clearLocalSession();
    if (!ref.mounted) return scheduledAt;
    _signedOut(
      reason: SignedOutReason.deletionScheduled,
      deletionScheduledAt: scheduledAt,
    );
    return scheduledAt;
  }

  void _setUser(MeView user) {
    _retry?.cancel();
    _attempts = 0;
    _identify(user);
    if (!user.isReadOnlyRestricted) {
      ref.read(restrictionReasonProvider.notifier).set(null);
    }
    state = AsyncData(AuthAuthenticated(user));
    unawaited(_repository.saveUser(user));
  }

  void _signedOut({
    SignedOutReason reason = SignedOutReason.none,
    DateTime? deletionScheduledAt,
  }) {
    _session++;
    _retry?.cancel();
    unawaited(_repository.clearSavedData());
    _identify(null);
    state = AsyncData(
      AuthUnauthenticated(
        reason: reason,
        deletionScheduledAt: deletionScheduledAt,
      ),
    );
  }

  bool get _unconfirmed => switch (state.value) {
    AuthAuthenticated(confirmed: false) => true,
    _ => false,
  };

  /// Replaces the saved profile with the server's answer.
  Future<void> _confirm() async {
    _retry?.cancel();
    if (!ref.mounted || _confirming || !_unconfirmed) return;
    _confirming = true;
    final session = _session;
    try {
      final user = await _repository.restoreSession();
      if (!ref.mounted || session != _session) return;
      if (user == null) {
        _signedOut(reason: SignedOutReason.sessionExpired);
      } else {
        _setUser(user);
      }
    } on AppFailure {
      // Offline, slow or failing server: keep the saved app and ask again.
      if (!ref.mounted || session != _session || !_unconfirmed) return;
      final delay = _retryDelays[min(_attempts++, _retryDelays.length - 1)];
      _retry = Timer(Duration(seconds: delay), () => unawaited(_confirm()));
    } finally {
      _confirming = false;
    }
  }

  /// A request was refused because the account is suspended or banned: the
  /// saved data must not keep the app open, not even until `/me` answers.
  void _block() {
    unawaited(_repository.clearSavedData());
    if (state.value case AuthAuthenticated(:final user, confirmed: false)) {
      final banned = ref.read(tokenManagerProvider).restrictedAsBanned;
      state = AsyncData(
        AuthAuthenticated(
          user.copyWith(
            status: banned ? UserStatus.banned : UserStatus.suspended,
          ),
          confirmed: false,
        ),
      );
    }
  }

  void _identify(MeView? user) =>
      ref.read(crashReporterProvider).setUserId(user?.id);

  void _onSessionEvent(SessionEvent event) {
    switch (event) {
      case SessionEvent.expired:
        _signedOut(reason: SignedOutReason.sessionExpired);
      case SessionEvent.restricted:
        _block();
        unawaited(refreshMe().catchError((Object _) {}));
      case SessionEvent.accountStateChanged:
        final reason = ref.read(tokenManagerProvider).restrictionReason;
        if (reason != null) {
          ref.read(restrictionReasonProvider.notifier).set(reason);
        }
        // The session is valid; only the cached status was stale.
        unawaited(refreshMe().catchError((Object _) {}));
    }
  }
}

/// Why staff put the account in read-only mode (`details.reason` of the last
/// `403 ACCOUNT_RESTRICTED`), for the status banner. In memory only.
final restrictionReasonProvider = NotifierProvider<RestrictionReason, String?>(
  RestrictionReason.new,
);

class RestrictionReason extends Notifier<String?> {
  @override
  String? build() => null;

  void set(String? reason) => state = reason;
}

/// True between a successful registration and the first settings sync: the
/// new account has server defaults, so the language/theme chosen on the
/// device are pushed to the server instead of being overwritten by them.
final freshRegistrationProvider = StateProvider<bool>((ref) => false);

/// The global authentication controller.
final authControllerProvider = AsyncNotifierProvider<AuthController, AuthState>(
  AuthController.new,
);

/// Synchronous view of the auth state: `AuthUnknown` while restoring or when
/// restoring failed (the splash shows the error).
final authStateProvider = Provider<AuthState>(
  (ref) => ref.watch(authControllerProvider).value ?? const AuthUnknown(),
);

/// The signed-in user or `null`.
final currentUserProvider = Provider<MeView?>(
  (ref) => switch (ref.watch(authStateProvider)) {
    AuthAuthenticated(:final user) => user,
    _ => null,
  },
);
