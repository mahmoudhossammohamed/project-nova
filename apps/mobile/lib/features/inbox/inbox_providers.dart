import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/pagination/paged_notifier.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/realtime/realtime_providers.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/chat/chat_providers.dart';
import 'package:nova_app/features/inbox/domain/conversation_list_logic.dart';
import 'package:nova_app/features/notifications/presentation/controllers/notifications_controller.dart';
import 'package:nova_app/shared/models/conversation_view.dart';

/// Keeps the realtime connection aligned with the session: connected while
/// signed in and the app is in the foreground, closed on logout/background.
/// Watched by the app shell.
final realtimeLifecycleProvider = Provider<void>((ref) {
  final signedIn = ref.watch(currentUserProvider.select((u) => u != null));
  final foreground = ref.watch(appForegroundProvider);
  final client = ref.watch(realtimeClientProvider);
  if (signedIn && foreground) {
    unawaited(client.start());
  } else {
    unawaited(client.stop());
  }
});

/// Total unread chat messages: fetched once, then driven by `unread:update`
/// and refetched after every reconnect.
class UnreadMessagesNotifier extends Notifier<int> {
  @override
  int build() {
    final signedIn = ref.watch(currentUserProvider.select((u) => u != null));
    if (!signedIn) return 0;
    final sub = ref.watch(realtimeEventsProvider).listen((event) {
      if (event is UnreadUpdateEvent) state = event.total;
    });
    ref
      ..onDispose(() => unawaited(sub.cancel()))
      ..listen(realtimeConnectionProvider, (prev, next) {
        final was = prev?.value?.isConnected ?? false;
        final now = next.value?.isConnected ?? false;
        if (!was && now) unawaited(refresh());
      });
    unawaited(Future<void>.microtask(refresh));
    return 0;
  }

  /// Re-reads the total from the server.
  Future<void> refresh() async {
    if (!ref.mounted) return;
    try {
      final count = await ref.read(chatRepositoryProvider).unreadMessageCount();
      if (ref.mounted) state = count;
    } on AppFailure {
      // Keep the last known value.
    }
  }

  /// Overrides the total (derived from the list after local changes).
  void set(int total) => state = total;
}

/// Unread chat messages.
final unreadMessagesProvider = NotifierProvider<UnreadMessagesNotifier, int>(
  UnreadMessagesNotifier.new,
);

/// Unread messages + unread notifications, shown on the Inbox tab badge.
final unreadInboxCountProvider = Provider<int>(
  (ref) =>
      ref.watch(unreadMessagesProvider) +
      ref.watch(unreadNotificationsProvider),
);

/// Search text of the inbox (`q` of `GET /conversations`).
class InboxQueryNotifier extends Notifier<String> {
  @override
  String build() => '';

  /// Sets the query.
  // ignore: use_setters_to_change_properties
  void setQuery(String value) => state = value.trim();
}

/// Current inbox search text.
final inboxQueryProvider = NotifierProvider<InboxQueryNotifier, String>(
  InboxQueryNotifier.new,
);

/// The conversation list: cursor paging, search, realtime upserts, optimistic
/// delete with rollback.
class ConversationsNotifier extends PagedNotifier<ConversationView> {
  @override
  PagedState<ConversationView> build() {
    ref.watch(inboxQueryProvider);
    final sub = ref.watch(realtimeEventsProvider).listen(_onEvent);
    ref
      ..onDispose(() => unawaited(sub.cancel()))
      ..listen(realtimeConnectionProvider, (prev, next) {
        final was = prev?.value?.isConnected ?? false;
        final now = next.value?.isConnected ?? false;
        if (!was && now && state.hasLoaded) unawaited(refresh());
      });
    return super.build();
  }

  void _onEvent(RealtimeEvent event) {
    // Searching shows a filtered subset: do not inject unrelated rows.
    if (event is ConversationUpdatedEvent &&
        ref.read(inboxQueryProvider).isEmpty &&
        state.hasLoaded) {
      state = state.copyWith(
        items: upsertConversation(state.items, event.conversation),
      );
    }
  }

  @override
  Future<CursorPage<ConversationView>> fetchPage(String? cursor) {
    final query = ref.read(inboxQueryProvider);
    return ref
        .read(chatRepositoryProvider)
        .conversations(query: query, cursor: cursor);
  }

  @override
  String idOf(ConversationView item) => item.id;

  /// Hides the conversation; restored when the request fails.
  Future<bool> delete(String id) async {
    final before = state.items;
    removeWhere((c) => c.id == id);
    try {
      await ref.read(chatRepositoryProvider).deleteConversation(id);
      if (ref.mounted) {
        unawaited(ref.read(unreadMessagesProvider.notifier).refresh());
      }
      return true;
    } on AppFailure {
      if (ref.mounted) state = state.copyWith(items: before);
      return false;
    }
  }

  /// Zeroes the unread badge of [id] (the chat screen marked it read).
  void markConversationRead(String id) =>
      updateItem(id, (c) => c.copyWith(unreadCount: 0));
}

/// The inbox list.
final conversationsProvider =
    NotifierProvider<ConversationsNotifier, PagedState<ConversationView>>(
      ConversationsNotifier.new,
    );
