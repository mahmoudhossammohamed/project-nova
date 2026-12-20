import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/realtime/realtime_client.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/realtime/realtime_socket.dart';

/// Creates the sockets (override in tests with a fake).
final realtimeSocketFactoryProvider = Provider<RealtimeSocketFactory>(
  (ref) =>
      ({required url, required token}) =>
          SocketIoRealtimeSocket(url: url, token: token),
);

/// The app's single realtime connection. It does not connect by itself:
/// `realtimeLifecycleProvider` (inbox feature) starts/stops it from the
/// auth state and the app lifecycle.
final realtimeClientProvider = Provider<RealtimeClient>((ref) {
  final tokens = ref.watch(tokenManagerProvider);
  final client = SocketRealtimeClient(
    url: ref.watch(appConfigProvider).wsUrl,
    socketFactory: ref.watch(realtimeSocketFactoryProvider),
    readToken: tokens.read,
    refreshToken: (rejected) =>
        tokens.refreshAfterUnauthorized(rejectedAccessToken: rejected),
  );
  ref.onDispose(() => unawaited(client.dispose()));
  return client;
});

/// Connection state for the UI (starts with the current state).
final realtimeConnectionProvider = StreamProvider<RealtimeConnectionState>((
  ref,
) async* {
  final client = ref.watch(realtimeClientProvider);
  yield client.state;
  yield* client.states;
});

/// All decoded server events.
final realtimeEventsProvider = Provider<Stream<RealtimeEvent>>(
  (ref) => ref.watch(realtimeClientProvider).events,
);

/// True while the app is in the foreground. The realtime connection is only
/// kept open in the foreground (push notifications cover the background).
final appForegroundProvider = NotifierProvider<AppForegroundNotifier, bool>(
  AppForegroundNotifier.new,
);

/// Tracks `AppLifecycleState` (inactive – e.g. a system dialog – counts as
/// foreground).
class AppForegroundNotifier extends Notifier<bool> with WidgetsBindingObserver {
  @override
  bool build() {
    final binding = WidgetsBinding.instance..addObserver(this);
    ref.onDispose(() => binding.removeObserver(this));
    final current = binding.lifecycleState;
    return current == null || current == AppLifecycleState.resumed;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    this.state = switch (state) {
      AppLifecycleState.resumed || AppLifecycleState.inactive => true,
      AppLifecycleState.hidden ||
      AppLifecycleState.paused ||
      AppLifecycleState.detached => false,
    };
  }
}
