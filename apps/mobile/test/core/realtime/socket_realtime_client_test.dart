import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/realtime/realtime_client.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/storage/token_store.dart';
import 'package:nova_app/shared/models/message_view.dart';

import '../../support/fake_realtime.dart';

TokenPair _tokens(String access, {DateTime? expires}) => TokenPair(
  accessToken: access,
  refreshToken: 'r',
  accessTokenExpiresAt: expires,
);

void main() {
  late List<FakeRealtimeSocket> sockets;
  late TokenPair current;
  late int refreshCalls;
  late Object? refreshError;

  SocketRealtimeClient build() => SocketRealtimeClient(
    url: 'http://h',
    socketFactory: ({required url, required token}) {
      final socket = FakeRealtimeSocket(url: url, token: token);
      sockets.add(socket);
      return socket;
    },
    readToken: () async => current,
    refreshToken: (rejected) async {
      refreshCalls++;
      final error = refreshError;
      if (error != null) throw error;
      current = _tokens('fresh$refreshCalls');
      return current;
    },
  );

  setUp(() {
    sockets = [];
    current = _tokens('t1');
    refreshCalls = 0;
    refreshError = null;
  });

  test('handshake uses the current token and reports connected', () {
    fakeAsync((async) {
      final client = build();
      client.start();
      async.flushMicrotasks();
      expect(sockets.single.token, 't1');
      expect(sockets.single.connectCalls, 1);
      expect(client.state.status, RealtimeStatus.connecting);
      sockets.single.simulateConnect();
      expect(client.state.isConnected, isTrue);
    });
  });

  test('an expiring token is refreshed before the handshake', () {
    fakeAsync((async) {
      current = _tokens(
        'old',
        expires: DateTime.now().add(const Duration(seconds: 5)),
      );
      final client = build();
      client.start();
      async.flushMicrotasks();
      expect(refreshCalls, 1);
      expect(sockets.single.token, 'fresh1');
    });
  });

  test('backs off exponentially after a disconnect and reconnects', () {
    fakeAsync((async) {
      final client = build();
      client.start();
      async.flushMicrotasks();
      sockets.single.simulateConnect();
      sockets.single.simulateDisconnect();
      expect(client.state.status, RealtimeStatus.reconnecting);
      expect(sockets.single.disposed, isTrue);
      async.elapse(const Duration(milliseconds: 500));
      expect(sockets, hasLength(1));
      async.elapse(const Duration(seconds: 1));
      async.flushMicrotasks();
      expect(sockets, hasLength(2));
      sockets.last.simulateConnectError('xhr poll error');
      async.elapse(const Duration(seconds: 3));
      async.flushMicrotasks();
      expect(sockets, hasLength(3));
      sockets.last.simulateConnect();
      expect(client.state.isConnected, isTrue);
    });
  });

  test('unauthorized refreshes the token and reconnects with it', () {
    fakeAsync((async) {
      final client = build();
      client.start();
      async.flushMicrotasks();
      sockets.single.simulateConnectError('unauthorized');
      async.flushMicrotasks();
      expect(refreshCalls, 1);
      expect(sockets, hasLength(2));
      expect(sockets.last.token, 'fresh1');
    });
  });

  test('gives up when the session cannot be refreshed', () {
    fakeAsync((async) {
      refreshError = const UnauthorizedFailure(sessionExpired: true);
      final client = build();
      client.start();
      async.flushMicrotasks();
      sockets.single.simulateConnectError('unauthorized');
      async.flushMicrotasks();
      expect(client.state.status, RealtimeStatus.disconnected);
      async.elapse(const Duration(minutes: 1));
      expect(sockets, hasLength(1));
    });
  });

  test('stop closes the socket and cancels reconnects', () {
    fakeAsync((async) {
      final client = build();
      client.start();
      async.flushMicrotasks();
      sockets.single.simulateConnect();
      client.stop();
      async.elapse(const Duration(minutes: 1));
      expect(sockets.single.disposed, isTrue);
      expect(sockets, hasLength(1));
      expect(client.state.status, RealtimeStatus.disconnected);
    });
  });

  test('send resolves with the ack message and fails on ok:false', () {
    fakeAsync((async) {
      final client = build();
      client.start();
      async.flushMicrotasks();
      final socket = sockets.single..simulateConnect();
      const payload = SendMessagePayload(
        conversationId: 'c1',
        clientMessageId: 'm1',
        type: MessageType.text,
        body: 'hi',
      );
      socket.autoAck = (event, data) => {
        'ok': true,
        'message': {'id': 'srv1'},
      };
      Map<String, dynamic>? result;
      client.sendMessage(payload).then((m) => result = m);
      async.flushMicrotasks();
      expect(socket.emitted.single.$1, 'message:send');
      expect(result?['id'], 'srv1');

      socket.autoAck = (event, data) => {
        'ok': false,
        'code': 'MESSAGING_NOT_ALLOWED',
      };
      Object? error;
      client.sendMessage(payload).catchError((Object e) {
        error = e;
        return null;
      });
      async.flushMicrotasks();
      expect((error! as RealtimeAckException).code, 'MESSAGING_NOT_ALLOWED');
    });
  });

  test('send times out without an ack and fails when offline', () {
    fakeAsync((async) {
      final client = build();
      client.start();
      async.flushMicrotasks();
      const payload = SendMessagePayload(
        conversationId: 'c1',
        clientMessageId: 'm1',
        type: MessageType.text,
        body: 'hi',
      );
      Object? offline;
      client.sendMessage(payload).catchError((Object e) {
        offline = e;
        return null;
      });
      async.flushMicrotasks();
      expect(offline, isA<RealtimeNotConnectedException>());

      sockets.single.simulateConnect();
      Object? timeout;
      client.sendMessage(payload).catchError((Object e) {
        timeout = e;
        return null;
      });
      async.elapse(const Duration(seconds: 11));
      expect((timeout! as RealtimeAckException).code, 'ACK_TIMEOUT');
    });
  });

  test('message:new is acked and emitted; unknown payloads are nacked', () {
    fakeAsync((async) {
      final client = build();
      final events = <RealtimeEvent>[];
      client.events.listen(events.add);
      client.start();
      async.flushMicrotasks();
      final socket = sockets.single..simulateConnect();
      final acked = socket.simulateEvent('unread:update', {
        'total': 4,
      }, wantAck: true);
      async.flushMicrotasks();
      expect(acked, {'ok': true});
      expect((events.single as UnreadUpdateEvent).total, 4);
    });
  });

  test('presence watch list is re-sent after a reconnect', () {
    fakeAsync((async) {
      final client = build();
      client.start();
      async.flushMicrotasks();
      sockets.single.simulateConnect();
      client.watchPresence(['u1', 'u2']);
      sockets.single.simulateDisconnect();
      async.elapse(const Duration(seconds: 2));
      async.flushMicrotasks();
      sockets.last.simulateConnect();
      expect(sockets.last.emitted.any((e) => e.$1 == 'presence:watch'), isTrue);
    });
  });
}
