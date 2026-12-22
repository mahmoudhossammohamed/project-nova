import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;

/// Minimal socket surface the realtime client needs; implemented over
/// `socket_io_client` in production and by a fake in tests.
abstract interface class RealtimeSocket {
  /// Called when the handshake succeeded.
  set onConnect(void Function()? callback);

  /// Called when an established connection ended (transport lost, server
  /// disconnect).
  set onDisconnect(void Function(String reason)? callback);

  /// Called when the handshake failed; [message] is the server's reason
  /// (`unauthorized` for a rejected token).
  set onConnectError(void Function(String message)? callback);

  /// Called for every server event in [RealtimeEventNames.serverEvents];
  /// [ack] is non-null when the server wants an acknowledgement.
  set onEvent(
    void Function(String name, Object? data, void Function(Object?)? ack)?
    callback,
  );

  /// True while the handshake is complete.
  bool get connected;

  /// Starts connecting (the handshake is authenticated with the token the
  /// socket was created with).
  void connect();

  /// Emits [event]; when [ack] is given the server's acknowledgement is
  /// delivered to it.
  void emit(String event, Object? data, {void Function(Object?)? ack});

  /// Closes the connection and releases all listeners.
  void dispose();
}

/// Creates one (unconnected) socket for a handshake with [token].
typedef RealtimeSocketFactory = RealtimeSocket Function({
  required String url,
  required String token,
});

/// [RealtimeSocket] over `socket_io_client` (namespace `/realtime`, JWT in
/// the handshake `auth`, never in the query string). The library's own
/// reconnection is disabled: the client reconnects itself so it can refresh
/// the access token first.
class SocketIoRealtimeSocket implements RealtimeSocket {
  /// Prepares the socket; call [connect] to start.
  SocketIoRealtimeSocket({required String url, required String token})
    : _socket = io.io(
        '$url/realtime',
        io.OptionBuilder()
            .setTransports(['websocket', 'polling'])
            .setAuth({'token': token})
            .disableAutoConnect()
            .disableReconnection()
            .enableForceNew()
            .build(),
      ) {
    _socket
      ..onConnect((_) => _onConnect?.call())
      ..onDisconnect((reason) => _onDisconnect?.call('$reason'))
      ..onConnectError((error) => _onConnectError?.call(_messageOf(error)));
    for (final name in RealtimeEventNames.serverEvents) {
      // The library passes the ack callback as a 2nd argument when the
      // server requested one.
      _socket.on(name, (dynamic data, [dynamic ack]) {
        _onEvent?.call(
          name,
          data,
          ack is Function ? (result) => Function.apply(ack, [result]) : null,
        );
      });
    }
  }

  final io.Socket _socket;
  void Function()? _onConnect;
  void Function(String)? _onDisconnect;
  void Function(String)? _onConnectError;
  void Function(String, Object?, void Function(Object?)?)? _onEvent;

  static String _messageOf(dynamic error) {
    if (error is Map && error['message'] != null) return '${error['message']}';
    return '$error';
  }

  @override
  set onConnect(void Function()? callback) => _onConnect = callback;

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
  bool get connected => _socket.connected;

  @override
  void connect() => _socket.connect();

  @override
  void emit(String event, Object? data, {void Function(Object?)? ack}) {
    if (ack == null) {
      _socket.emit(event, data);
    } else {
      _socket.emitWithAck(event, data, ack: (dynamic result) => ack(result));
    }
  }

  @override
  void dispose() {
    _onConnect = null;
    _onDisconnect = null;
    _onConnectError = null;
    _onEvent = null;
    _socket
      ..clearListeners()
      ..disconnect()
      ..dispose();
  }
}
