import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/push/push_service.dart';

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
