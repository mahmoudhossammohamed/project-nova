import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Abstraction over the platform connectivity API (fakeable in tests).
abstract interface class ConnectivityService {
  /// Current state: `true` when at least one network interface is up.
  Future<bool> isOnline();

  /// Emits whenever the state changes (distinct values only).
  Stream<bool> get onlineChanges;
}

/// [ConnectivityService] backed by `connectivity_plus`.
///
/// Note: this reports *interface* availability, not true internet
/// reachability. Request-level `OfflineFailure`s remain authoritative.
class PlatformConnectivityService implements ConnectivityService {
  /// Creates the service; inject [connectivity] in tests.
  PlatformConnectivityService([Connectivity? connectivity])
    : _connectivity = connectivity ?? Connectivity();

  final Connectivity _connectivity;

  static bool _anyConnection(List<ConnectivityResult> results) =>
      results.any((result) => result != ConnectivityResult.none);

  @override
  Future<bool> isOnline() async =>
      _anyConnection(await _connectivity.checkConnectivity());

  @override
  Stream<bool> get onlineChanges =>
      _connectivity.onConnectivityChanged.map(_anyConnection).distinct();
}

/// The active [ConnectivityService].
final connectivityServiceProvider = Provider<ConnectivityService>(
  (ref) => PlatformConnectivityService(),
);

/// Live online/offline state (`true` until proven otherwise, so the offline
/// banner never flashes while the first check is running).
final isOnlineProvider = StreamProvider<bool>((ref) async* {
  final service = ref.watch(connectivityServiceProvider);
  yield await service.isOnline();
  yield* service.onlineChanges;
});
