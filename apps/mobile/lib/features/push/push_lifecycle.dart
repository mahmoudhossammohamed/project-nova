import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/features/auth/domain/entities/auth_state.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/push/push_service.dart';

/// Keeps the device token registered for the signed-in user, once the server
/// has confirmed the session. Watched by the app shell; a no-op while no push
/// transport exists.
final pushLifecycleProvider = Provider<void>((ref) {
  final signedIn = ref.watch(
    authStateProvider.select((s) => s is AuthAuthenticated && s.confirmed),
  );
  final push = ref.watch(pushServiceProvider);
  if (!signedIn || !push.isSupported) return;
  final registrar = ref.watch(pushRegistrarProvider);
  unawaited(registrar.sync());
  final sub = push.tokenRefreshes.listen((_) => unawaited(registrar.sync()));
  ref.onDispose(() => unawaited(sub.cancel()));
});
