import 'package:fake_async/fake_async.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/realtime/realtime_client.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/realtime/realtime_providers.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/chat/domain/entities/chat_message.dart';
import 'package:nova_app/features/chat/presentation/controllers/chat_controller.dart';
import 'package:nova_app/shared/models/me_view.dart';
import 'package:nova_app/shared/models/message_view.dart';

import '../../support/fake_realtime.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

Map<String, Object?> msg(
  String id, {
  String sender = 'peer',
  String? clientId,
  String body = 'hi',
  DateTime? at,
  String status = 'SENT',
}) => {
  'id': id,
  'conversationId': 'c1',
  'senderId': sender,
  'createdAt': (at ?? DateTime.utc(2025, 1, 1, 12)).toIso8601String(),
  'clientMessageId': clientId,
  'type': 'TEXT',
  'body': body,
  'status': status,
};

Map<String, Object?> page(List<Map<String, Object?>> items, [String? next]) => {
  'items': items,
  'nextCursor': next,
};

void main() {
  late TestHarness h;
  late FakeRealtimeClient rt;
  late int idCounter;

  ProviderContainer make() {
    final c = ProviderContainer(
      retry: (_, _) => null,
      overrides: [
        ...h.overrides,
        realtimeClientProvider.overrideWithValue(rt),
        currentUserProvider.overrideWithValue(
          MeView.fromJson(meJson(id: 'me')),
        ),
        clientMessageIdGeneratorProvider.overrideWithValue(
          () => 'cid-${++idCounter}',
        ),
      ],
    );
    addTearDown(c.dispose);
    return c;
  }

  Future<ProviderContainer> loaded({
    List<Map<String, Object?>> items = const [],
    String? next,
  }) async {
    h.http
      ..onJson('GET', '/conversations/c1/messages', 200, page(items, next))
      ..onJson('POST', '/conversations/c1/read', 200, <String, Object?>{});
    final c = make();
    c.listen(chatControllerProvider('c1'), (_, _) {});
    await pumpEventQueue();
    return c;
  }

  setUp(() async {
    h = await TestHarness.create();
    rt = FakeRealtimeClient();
    idCounter = 0;
  });

  test('loads history, paginates and merges without duplicates', () async {
    final c = await loaded(
      items: [msg('m3', at: DateTime.utc(2025, 1, 1, 12, 3))],
      next: 'cur',
    );
    var s = c.read(chatControllerProvider('c1'));
    expect(s.messages.map((m) => m.key), ['m3']);
    expect(s.canLoadMore, isTrue);

    h.http.onJson(
      'GET',
      '/conversations/c1/messages',
      200,
      page([
        msg('m3', at: DateTime.utc(2025, 1, 1, 12, 3)),
        msg('m2', at: DateTime.utc(2025, 1, 1, 12, 2)),
      ]),
    );
    await c.read(chatControllerProvider('c1').notifier).loadMore();
    s = c.read(chatControllerProvider('c1'));
    expect(s.messages.map((m) => m.key), ['m3', 'm2']);
    expect(s.hasReachedEnd, isTrue);
    expect(
      h.http
          .requestsTo('GET', '/conversations/c1/messages')
          .last
          .queryParameters['cursor'],
      'cur',
    );
  });

  test('optimistic send over the socket is replaced by the ack', () async {
    final c = await loaded();
    rt
      ..setStatus(RealtimeStatus.connected)
      ..onSend = (p) async =>
          msg('srv1', sender: 'me', clientId: p.clientMessageId, body: p.body!);
    final notifier = c.read(chatControllerProvider('c1').notifier);
    final future = notifier.sendText('  hello ');
    var s = c.read(chatControllerProvider('c1'));
    expect(s.messages.single.isLocal, isTrue);
    expect(s.messages.single.message.body, 'hello');
    await future;
    s = c.read(chatControllerProvider('c1'));
    expect(s.messages.single.message.id, 'srv1');
    expect(s.messages.single.sendState, SendState.sent);
    expect(rt.sent.single.clientMessageId, 'cid-1');

    // The echo through message:new must not duplicate it.
    rt.emitEvent(
      MessageNewEvent(
        MessageView.fromJson(
          msg('srv1', sender: 'me', clientId: 'cid-1', body: 'hello'),
        ),
      ),
    );
    await pumpEventQueue();
    expect(c.read(chatControllerProvider('c1')).messages, hasLength(1));
  });

  test('blank text is ignored', () async {
    final c = await loaded();
    await c.read(chatControllerProvider('c1').notifier).sendText('   ');
    expect(c.read(chatControllerProvider('c1')).messages, isEmpty);
  });

  test('a failed send can be retried with the same clientMessageId', () async {
    final c = await loaded();
    h.http.onJson('POST', '/conversations/c1/messages', 500, {
      'error': {'code': 'INTERNAL', 'message': 'boom'},
    });
    final notifier = c.read(chatControllerProvider('c1').notifier);
    await notifier.sendText('x');
    var entry = c.read(chatControllerProvider('c1')).messages.single;
    expect(entry.sendState, SendState.failed);

    h.http.onJson(
      'POST',
      '/conversations/c1/messages',
      200,
      msg('srv2', sender: 'me', clientId: 'cid-1', body: 'x'),
    );
    await notifier.retry(entry.key);
    entry = c.read(chatControllerProvider('c1')).messages.single;
    expect(entry.message.id, 'srv2');
    final sent = h.http.requestsTo('POST', '/conversations/c1/messages');
    expect((sent.first.data as Map)['clientMessageId'], 'cid-1');
    expect((sent.last.data as Map)['clientMessageId'], 'cid-1');
  });

  test('a forbidden send blocks the composer', () async {
    final c = await loaded();
    rt
      ..setStatus(RealtimeStatus.connected)
      ..onSend = (p) async =>
          throw const RealtimeAckException(code: 'MESSAGING_NOT_ALLOWED');
    await c.read(chatControllerProvider('c1').notifier).sendText('x');
    final s = c.read(chatControllerProvider('c1'));
    expect(s.sendBlocked, isA<ForbiddenFailure>());
    expect(s.messages.single.sendState, SendState.failed);
  });

  test('status events never downgrade; deletion tombstones', () async {
    final c = await loaded(
      items: [msg('m1', sender: 'me', status: 'READ')],
    );
    rt.emitEvent(
      MessageStatusEvent(
        conversationId: 'c1',
        messageIds: const ['m1'],
        status: MessageStatus.delivered,
        at: DateTime.utc(2025, 1, 2),
      ),
    );
    await pumpEventQueue();
    expect(
      c.read(chatControllerProvider('c1')).messages.single.message.status,
      MessageStatus.read,
    );

    rt.emitEvent(
      const MessageDeletedEvent(
        conversationId: 'c1',
        messageId: 'm1',
        scope: 'everyone',
      ),
    );
    await pumpEventQueue();
    final m = c.read(chatControllerProvider('c1')).messages.single.message;
    expect(m.isDeleted, isTrue);
    expect(m.body, isNull);
  });

  test('delete for everyone calls the API with the scope', () async {
    final c = await loaded(items: [msg('m1', sender: 'me')]);
    h.http.onJson('DELETE', '/messages/m1', 200, <String, Object?>{});
    final notifier = c.read(chatControllerProvider('c1').notifier);
    final ok = await notifier.deleteMessage(
      c.read(chatControllerProvider('c1')).messages.single.message,
      MessageDeleteScope.everyone,
    );
    expect(ok, isTrue);
    expect(h.http.requests.last.path, endsWith('/messages/m1?scope=everyone'));
    expect(
      c.read(chatControllerProvider('c1')).messages.single.message.isDeleted,
      isTrue,
    );
  });

  test('typing start is sent once and stop after the idle delay', () {
    fakeAsync((async) {
      final c = make();
      c.listen(chatControllerProvider('c1'), (_, _) {});
      final notifier = c.read(chatControllerProvider('c1').notifier);
      notifier
        ..onComposerChanged('h')
        ..onComposerChanged('he')
        ..onComposerChanged('hel');
      expect(rt.typing, [('c1', true)]);
      async.elapse(const Duration(seconds: 2));
      notifier.onComposerChanged('hell');
      async.elapse(const Duration(seconds: 2));
      expect(rt.typing, [('c1', true)]);
      async.elapse(const Duration(seconds: 2));
      expect(rt.typing.last, ('c1', false));
    });
  });

  test('marks the newest incoming message as read', () async {
    await loaded(
      items: [
        msg('m9'),
        msg('m8', sender: 'me'),
      ],
    );
    expect(rt.reads.single, ('c1', 'm9'));
  });
}
