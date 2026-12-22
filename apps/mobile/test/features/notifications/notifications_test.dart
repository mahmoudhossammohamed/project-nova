import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/realtime/realtime_providers.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/notifications/domain/notification_target.dart';
import 'package:nova_app/features/notifications/presentation/controllers/notifications_controller.dart';
import 'package:nova_app/shared/models/me_view.dart';
import 'package:nova_app/shared/models/notification_view.dart';

import '../../support/fake_realtime.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

Map<String, Object?> note(
  String id, {
  String type = 'VIDEO_LIKE',
  bool read = false,
  String? entityType,
  String? entityId,
  Map<String, Object?> data = const {},
}) => {
  'id': id,
  'createdAt': DateTime.utc(2025).toIso8601String(),
  'type': type,
  'entityType': entityType,
  'entityId': entityId,
  'data': data,
  'isRead': read,
  'actor': {'id': 'a', 'username': 'ada', 'displayName': 'Ada'},
};

void main() {
  group('notificationLocation', () {
    String? loc(Map<String, Object?> json) =>
        notificationLocation(NotificationView.fromJson(json));

    test('maps entity types to routes', () {
      expect(
        loc(note('1', entityType: 'VIDEO', entityId: 'v1')),
        contains('v1'),
      );
      expect(loc(note('2', type: 'NEW_FOLLOWER')), contains('ada'));
      expect(
        loc(note('3', type: 'MESSAGE', data: {'conversationId': 'c9'})),
        contains('c9'),
      );
      expect(
        loc(note('4', type: 'COMMENT', data: {'videoId': 'v7'})),
        contains('v7'),
      );
    });

    test('returns null when nothing can be opened', () {
      expect(loc(note('5', type: 'SYSTEM')), isNull);
    });
  });

  group('NotificationsNotifier', () {
    late TestHarness h;
    late FakeRealtimeClient rt;
    late ProviderContainer container;

    setUp(() async {
      h = await TestHarness.create();
      rt = FakeRealtimeClient();
      h.http
        ..onJson('GET', '/notifications/unread-count', 200, {'count': 2})
        ..onJson('GET', '/notifications', 200, {
          'items': [note('n1'), note('n2', read: true)],
          'nextCursor': null,
        })
        ..onJson('POST', '/notifications/n1/read', 200, <String, Object?>{})
        ..onJson('POST', '/notifications/read-all', 200, <String, Object?>{})
        ..onJson('DELETE', '/notifications/n1', 200, <String, Object?>{});
      container = ProviderContainer(
        retry: (_, _) => null,
        overrides: [
          ...h.overrides,
          realtimeClientProvider.overrideWithValue(rt),
          currentUserProvider.overrideWithValue(MeView.fromJson(meJson())),
        ],
      );
      addTearDown(container.dispose);
      container
        ..listen(notificationsProvider, (_, _) {})
        ..listen(unreadNotificationsProvider, (_, _) {});
      await pumpEventQueue();
    });

    test('mark read updates the item and the badge', () async {
      expect(container.read(unreadNotificationsProvider), 2);
      await container.read(notificationsProvider.notifier).markRead('n1');
      final items = container.read(notificationsProvider).items;
      expect(items.first.isRead, isTrue);
      expect(container.read(unreadNotificationsProvider), 1);
    });

    test('mark all read clears the badge', () async {
      await container.read(notificationsProvider.notifier).markAllRead();
      expect(
        container.read(notificationsProvider).items.every((n) => n.isRead),
        isTrue,
      );
      expect(container.read(unreadNotificationsProvider), 0);
    });

    test('delete removes the item', () async {
      await container.read(notificationsProvider.notifier).delete('n1');
      expect(container.read(notificationsProvider).items.map((n) => n.id), [
        'n2',
      ]);
    });

    test('realtime notification is prepended', () async {
      rt.emitEvent(NotificationNewEvent(NotificationView.fromJson(note('n0'))));
      await pumpEventQueue();
      expect(container.read(notificationsProvider).items.first.id, 'n0');
    });
  });
}
