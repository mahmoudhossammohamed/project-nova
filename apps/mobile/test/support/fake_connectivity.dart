import 'dart:async';

import 'package:nova_app/core/connectivity/connectivity_service.dart';

/// Controllable [ConnectivityService] for tests.
class FakeConnectivityService implements ConnectivityService {
  /// Starts online unless [online] is false.
  FakeConnectivityService({bool online = true}) : _online = online;

  bool _online;
  final StreamController<bool> _controller = StreamController<bool>.broadcast();

  /// Flips the connectivity and notifies listeners.
  void setOnline({required bool online}) {
    _online = online;
    _controller.add(online);
  }

  @override
  Future<bool> isOnline() async => _online;

  @override
  Stream<bool> get onlineChanges => _controller.stream;
}
