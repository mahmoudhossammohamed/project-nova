import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/features/chat/domain/entities/chat_message.dart';
import 'package:nova_app/features/chat/domain/entities/chat_timeline.dart';
import 'package:nova_app/shared/models/message_view.dart';

MessageView m(String id, DateTime at, {String sender = 'a', String? cid}) =>
    MessageView(
      id: id,
      conversationId: 'c',
      senderId: sender,
      createdAt: at,
      clientMessageId: cid,
      body: id,
    );

void main() {
  final t = DateTime.utc(2025, 1, 1, 12);

  test('server copy replaces the optimistic one with the same client id', () {
    final local = ChatMessage.pending(message: m('local:x', t, cid: 'x'));
    final merged = mergeMessages([local], [m('s1', t, cid: 'x')]);
    expect(merged, hasLength(1));
    expect(merged.single.message.id, 's1');
    expect(merged.single.isLocal, isFalse);
  });

  test('sorts newest first and dedupes by id', () {
    final merged = mergeMessages(
      [ChatMessage(message: m('a', t))],
      [m('b', t.add(const Duration(minutes: 1))), m('a', t)],
    );
    expect(merged.map((e) => e.key), ['b', 'a']);
  });

  test('delete for everyone window is 48h and sender only', () {
    final msg = m('s', t, sender: 'me');
    bool can(Duration age, {String me = 'me'}) =>
        canDeleteForEveryone(msg, currentUserId: me, now: t.add(age));
    expect(can(const Duration(hours: 47)), isTrue);
    expect(can(const Duration(hours: 49)), isFalse);
    expect(can(const Duration(hours: 1), me: 'other'), isFalse);
  });

  test('timeline inserts a day separator between different days', () {
    final items = buildTimeline(
      mergeMessages(const [], [
        m('a', DateTime(2025, 1, 1, 10)),
        m('b', DateTime(2025, 1, 1, 11)),
        m('c', DateTime(2025, 1, 2, 9)),
      ]),
    );
    expect(items.whereType<TimelineDay>(), hasLength(2));
  });
}
