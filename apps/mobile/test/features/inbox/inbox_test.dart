import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/realtime/realtime_providers.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/inbox/domain/conversation_list_logic.dart';
import 'package:nova_app/features/inbox/inbox_providers.dart';
import 'package:nova_app/features/inbox/presentation/screens/inbox_screen.dart';
import 'package:nova_app/features/inbox/presentation/widgets/conversation_tile.dart';
import 'package:nova_app/shared/models/conversation_view.dart';
import 'package:nova_app/shared/models/me_view.dart';

import '../../support/fake_realtime.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

Map<String, Object?> conv(
  String id, {
  int unread = 0,
  DateTime? at,
  String name = 'Grace',
  bool online = false,
  String? last,
}) => {
  'id': id,
  'participant': {
    'id': 'p-$id',
    'username': 'u$id',
    'displayName': name,
    'isOnline': online,
  },
  'updatedAt': (at ?? DateTime.utc(2025)).toIso8601String(),
  'unreadCount': unread,
  if (last != null)
    'lastMessage': {
      'id': 'm-$id',
      'conversationId': id,
      'senderId': 'p-$id',
      'createdAt': DateTime.utc(2025).toIso8601String(),
      'type': 'TEXT',
      'body': last,
    },
};

void main() {
  group('list logic', () {
    ConversationView c(String id, int unread, int day) =>
        ConversationView.fromJson(
          conv(id, unread: unread, at: DateTime.utc(2025, 1, day)),
        );

    test('upsert moves an updated conversation to the top', () {
      final list = upsertConversation([
        c('a', 0, 3),
        c('b', 0, 2),
      ], c('b', 1, 5));
      expect(list.map((e) => e.id), ['b', 'a']);
      expect(list.first.unreadCount, 1);
    });

    test('upsert inserts a new conversation by recency', () {
      final list = upsertConversation([c('a', 0, 3)], c('n', 0, 1));
      expect(list.map((e) => e.id), ['a', 'n']);
    });

    test('totalUnread sums the unread counts', () {
      expect(totalUnread([c('a', 2, 1), c('b', 3, 1)]), 5);
      expect(totalUnread(const []), 0);
    });
  });

  group('unread badge provider', () {
    test('combines messages and notifications, driven by realtime', () async {
      final h = await TestHarness.create();
      final rt = FakeRealtimeClient();
      h.http
        ..onJson('GET', '/conversations/unread-count', 200, {'count': 2})
        ..onJson('GET', '/notifications/unread-count', 200, {'count': 1});
      final container = ProviderContainer(
        retry: (_, _) => null,
        overrides: [
          ...h.overrides,
          realtimeClientProvider.overrideWithValue(rt),
          currentUserProvider.overrideWithValue(MeView.fromJson(meJson())),
        ],
      );
      addTearDown(container.dispose);
      container.listen(unreadInboxCountProvider, (_, _) {});
      await pumpEventQueue();
      expect(container.read(unreadInboxCountProvider), 3);

      rt.emitEvent(const UnreadUpdateEvent(7));
      rt.emitEvent(const NotificationUnreadCountEvent(4));
      await pumpEventQueue();
      expect(container.read(unreadInboxCountProvider), 11);
    });
  });

  group('InboxScreen', () {
    Future<void> pumpInbox(
      WidgetTester tester,
      TestHarness h, {
      Locale locale = const Locale('en'),
      FakeRealtimeClient? realtime,
    }) async {
      await tester.pumpWidget(
        h.app(
          locale: locale,
          child: const InboxScreen(),
          extraOverrides: [
            realtimeClientProvider.overrideWithValue(
              realtime ?? FakeRealtimeClient(),
            ),
            currentUserProvider.overrideWithValue(MeView.fromJson(meJson())),
          ],
        ),
      );
      await tester.pumpAndSettle();
    }

    Future<TestHarness> harness() async {
      final h = await TestHarness.create();
      h.http
        ..onJson('GET', '/conversations/unread-count', 200, {'count': 0})
        ..onJson('GET', '/notifications/unread-count', 200, {'count': 0});
      return h;
    }

    testWidgets('shows conversations with unread badge and online dot', (
      tester,
    ) async {
      final h = await harness();
      h.http.onJson('GET', '/conversations', 200, {
        'items': [
          conv('1', unread: 3, online: true, last: 'see you'),
          conv('2', name: 'Alan'),
        ],
        'nextCursor': null,
      });
      await pumpInbox(tester, h);
      expect(find.text('Grace'), findsOneWidget);
      expect(find.text('Alan'), findsOneWidget);
      expect(find.text('see you'), findsOneWidget);
      expect(find.byKey(const ValueKey('unread-badge')), findsOneWidget);
      expect(find.byKey(const ValueKey('online-dot')), findsOneWidget);
    });

    testWidgets('shows the empty state', (tester) async {
      final h = await harness();
      h.http.onJson('GET', '/conversations', 200, {
        'items': <Object?>[],
        'nextCursor': null,
      });
      await pumpInbox(tester, h);
      expect(find.byType(ListTile), findsNothing);
      expect(find.byType(InboxScreen), findsOneWidget);
      expect(find.text('Grace'), findsNothing);
      expect(find.widgetWithText(NovaButton, 'Find people'), findsOneWidget);
    });

    testWidgets('a search without matches offers to clear it', (tester) async {
      final h = await harness();
      h.http.onJson('GET', '/conversations', 200, {
        'items': <Object?>[],
        'nextCursor': null,
      });
      await pumpInbox(tester, h);
      await tester.enterText(find.byType(TextField), 'zzz');
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(NovaButton, 'Clear search'));
      await tester.pumpAndSettle();
      expect(find.widgetWithText(TextField, 'zzz'), findsNothing);
      expect(find.widgetWithText(NovaButton, 'Find people'), findsOneWidget);
    });

    testWidgets('shows a retry action on error', (tester) async {
      final h = await harness();
      h.http.onJson('GET', '/conversations', 500, {
        'error': {'code': 'INTERNAL', 'message': 'x'},
      });
      await pumpInbox(tester, h);
      expect(
        find.byType(FilledButton).evaluate().isNotEmpty ||
            find.byType(OutlinedButton).evaluate().isNotEmpty ||
            find.byType(TextButton).evaluate().isNotEmpty,
        isTrue,
      );
    });

    testWidgets('a presence change redraws only that row', (tester) async {
      final h = await harness();
      h.http.onJson('GET', '/conversations', 200, {
        'items': [conv('1'), conv('2', name: 'Alan')],
        'nextCursor': null,
      });
      final rt = FakeRealtimeClient();
      await pumpInbox(tester, h, realtime: rt);
      Widget field() => tester.widget(find.byType(TextField));
      Widget row(int i) => tester.widget(find.byType(ConversationTile).at(i));
      final search = field();
      final untouched = row(0);
      expect(find.byKey(const ValueKey('online-dot')), findsNothing);

      rt.emitEvent(const PresenceEvent(userId: 'p-2', online: true));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('online-dot')), findsOneWidget);
      expect(identical(row(0), untouched), isTrue);
      expect(identical(field(), search), isTrue);
    });

    testWidgets('renders in Arabic RTL', (tester) async {
      final h = await harness();
      h.http.onJson('GET', '/conversations', 200, {
        'items': [conv('1', unread: 1)],
        'nextCursor': null,
      });
      await pumpInbox(tester, h, locale: const Locale('ar'));
      expect(
        Directionality.of(tester.element(find.byType(InboxScreen))),
        TextDirection.rtl,
      );
      expect(find.text('Grace'), findsOneWidget);
    });
  });
}
