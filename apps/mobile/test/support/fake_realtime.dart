import 'dart:async';

import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/realtime/realtime_client.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/realtime/realtime_socket.dart';

/// Scriptable [RealtimeSocket]: tests decide when it connects or fails.
class FakeRealtimeSocket implements RealtimeSocket {
  /// Creates the socket; [token] is what the handshake was built with.
  FakeRealtimeSocket({this.url = '', this.token = ''});

  /// Server URL.
  final String url;

  /// Handshake token.
  final String token;

  /// Handshake-success callback.
  void Function()? onConnectCb;
  void Function(String)? _onDisconnect;
  void Function(String)? _onConnectError;
  void Function(String, Object?, void Function(Object?)?)? _onEvent;

  /// Emitted `(event, payload)` pairs.
  final List<(String, Object?)> emitted = [];

  /// Acks of emitted events by name; set to auto-answer.
  Object? Function(String event, Object? payload)? autoAck;

  /// True after [dispose].
  bool disposed = false;

  bool _connected = false;

  @override
  set onConnect(void Function()? callback) => onConnectCb = callback;

  @override
  set onDisconnect(void Function(String reason)? callback) =>
      _onDisconnect = callback;

  @override
  set onConnectError(void Function(String message)? callback) =>
      _onConnectError = callback;

  @override
  set onEvent(
    void Function(String name, Object? data, void Function(Object?)? ack)?
    callback,
  ) => _onEvent = callback;

  @override
  bool get connected => _connected;

  /// How often [connect] was called.
  int connectCalls = 0;

  @override
  void connect() => connectCalls++;

  /// Simulates a successful handshake.
  void simulateConnect() {
    _connected = true;
    onConnectCb?.call();
  }

  /// Simulates a rejected / failed handshake.
  void simulateConnectError(String message) => _onConnectError?.call(message);

  /// Simulates a lost connection.
  void simulateDisconnect([String reason = 'transport close']) {
    _connected = false;
    _onDisconnect?.call(reason);
  }

  /// Delivers a server event; returns what the client acked (if requested).
  Object? simulateEvent(String name, Object? data, {bool wantAck = false}) {
    Object? acked;
    _onEvent?.call(name, data, wantAck ? (r) => acked = r : null);
    return acked;
  }

  @override
  void emit(String event, Object? data, {void Function(Object?)? ack}) {
    emitted.add((event, data));
    final auto = autoAck;
    if (ack != null && auto != null) ack(auto(event, data));
  }

  @override
  void dispose() {
    disposed = true;
    _connected = false;
  }
}

/// In-memory [RealtimeClient] for feature tests.
class FakeRealtimeClient implements RealtimeClient {
  final StreamController<RealtimeEvent> _events =
      StreamController<RealtimeEvent>.broadcast();
  final StreamController<RealtimeConnectionState> _states =
      StreamController<RealtimeConnectionState>.broadcast();

  RealtimeConnectionState _state = const RealtimeConnectionState(
    RealtimeStatus.disconnected,
  );

  /// Messages sent through the socket.
  final List<SendMessagePayload> sent = [];

  /// `(conversationId, typing)` signals.
  final List<(String, bool)> typing = [];

  /// Read marks `(conversationId, upTo)`.
  final List<(String, String?)> reads = [];

  /// Answers `message:send`; throw to simulate an ack failure.
  Future<Json?> Function(SendMessagePayload payload)? onSend;

  @override
  RealtimeConnectionState get state => _state;

  @override
  Stream<RealtimeConnectionState> get states => _states.stream;

  @override
  Stream<RealtimeEvent> get events => _events.stream;

  /// Changes the connection state.
  void setStatus(RealtimeStatus status) {
    _state = RealtimeConnectionState(status);
    _states.add(_state);
  }

  /// Pushes a server event.
  void emitEvent(RealtimeEvent event) => _events.add(event);

  @override
  Future<void> start() async => setStatus(RealtimeStatus.connected);

  @override
  Future<void> stop() async => setStatus(RealtimeStatus.disconnected);

  @override
  Future<Json?> sendMessage(SendMessagePayload payload) async {
    sent.add(payload);
    final handler = onSend;
    if (handler == null) throw const RealtimeNotConnectedException();
    return handler(payload);
  }

  @override
  Future<void> markRead(String conversationId, {String? upToMessageId}) async {
    reads.add((conversationId, upToMessageId));
  }

  @override
  void setTyping(String conversationId, {required bool typing}) =>
      this.typing.add((conversationId, typing));

  @override
  void watchPresence(Iterable<String> userIds) {}

  @override
  Future<void> dispose() async {
    await _events.close();
    await _states.close();
  }
}
