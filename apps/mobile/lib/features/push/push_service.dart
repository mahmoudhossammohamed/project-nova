import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';

/// OS notification permission.
enum PushPermission {
  /// Allowed.
  granted,

  /// Refused (the user must enable it in system settings).
  denied,

  /// Not asked yet.
  notDetermined,

  /// This build has no push transport (no Firebase configured).
  unsupported,
}

/// Push transport. The shipped [NoopPushService] does nothing; a Firebase
/// implementation is added by following `docs/development/PUSH_NOTIFICATIONS.md`.
abstract interface class PushService {
  /// Whether a real transport is available.
  bool get isSupported;

  /// Current permission without prompting.
  Future<PushPermission> permission();

  /// Shows the system prompt (where applicable).
  Future<PushPermission> requestPermission();

  /// The device token, or `null` when unavailable.
  Future<String?> token();

  /// Token rotations.
  Stream<String> get tokenRefreshes;

  /// Route to open when a notification was tapped (`app://…` free form
  /// location such as `/chat/123`), emitted from foreground/background taps.
  Stream<String> get openedLocations;
}

/// Honest placeholder: no push is delivered. See the docs for enabling FCM.
class NoopPushService implements PushService {
  /// Creates the service.
  const NoopPushService();

  @override
  bool get isSupported => false;

  @override
  Future<PushPermission> permission() async => PushPermission.unsupported;

  @override
  Future<PushPermission> requestPermission() async =>
      PushPermission.unsupported;

  @override
  Future<String?> token() async => null;

  @override
  Stream<String> get tokenRefreshes => const Stream.empty();

  @override
  Stream<String> get openedLocations => const Stream.empty();
}

/// The push transport (override with a Firebase implementation).
final pushServiceProvider = Provider<PushService>(
  (ref) => const NoopPushService(),
);

/// Registers the device token with the backend (`POST /me/devices`) while
/// signed in and permission is granted, and keeps it fresh on rotation.
class PushRegistrar {
  /// Creates the registrar.
  PushRegistrar(this._ref);

  final Ref _ref;
  String? _registered;

  String get _platform =>
      defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android';

  /// Registers the current token when permission is already granted.
  /// Returns whether a token is registered.
  Future<bool> sync() async {
    final push = _ref.read(pushServiceProvider);
    if (!push.isSupported) return false;
    if (await push.permission() != PushPermission.granted) return false;
    final token = await push.token();
    return token != null && await _register(token);
  }

  /// Asks for permission (user-initiated) and registers on success.
  Future<PushPermission> enable() async {
    final push = _ref.read(pushServiceProvider);
    final result = await push.requestPermission();
    if (result == PushPermission.granted) await sync();
    return result;
  }

  Future<bool> _register(String token) async {
    if (token == _registered) return true;
    try {
      await _ref
          .read(apiClientProvider)
          .post('/me/devices', data: {'token': token, 'platform': _platform});
      _registered = token;
      return true;
    } on AppFailure {
      return false;
    }
  }

  /// Removes the token (`DELETE /me/devices/:token`); call before logout.
  Future<void> unregister() async {
    final token = _registered;
    if (token == null) return;
    try {
      await _ref
          .read(apiClientProvider)
          .delete('/me/devices/${Uri.encodeComponent(token)}');
      _registered = null;
    } on AppFailure {
      // Best effort; the server drops tokens of revoked sessions.
    }
  }
}

/// The registrar.
final pushRegistrarProvider = Provider<PushRegistrar>(PushRegistrar.new);

/// Keeps the device token registered for the signed-in user. Watched by the
/// app shell; a no-op while no push transport exists.
final pushLifecycleProvider = Provider<void>((ref) {
  final signedIn = ref.watch(currentUserProvider.select((u) => u != null));
  final push = ref.watch(pushServiceProvider);
  if (!signedIn || !push.isSupported) return;
  final registrar = ref.watch(pushRegistrarProvider);
  unawaited(registrar.sync());
  final sub = push.tokenRefreshes.listen((_) => unawaited(registrar.sync()));
  ref.onDispose(() => unawaited(sub.cancel()));
});
