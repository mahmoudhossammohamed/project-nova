import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/pagination/paged_notifier.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/realtime/realtime_providers.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/notifications/data/notifications_repository.dart';
import 'package:nova_app/shared/models/notification_view.dart';

/// Notifications REST repository.
final notificationsRepositoryProvider = Provider<NotificationsRepository>(
  (ref) => NotificationsRepository(ref.watch(apiClientProvider)),
);

/// Number of unread notifications: fetched once, then kept current by
/// `notification:unread-count` and local read/delete actions.
class UnreadNotificationsNotifier extends Notifier<int> {
  @override
  int build() {
    final signedIn = ref.watch(currentUserProvider.select((u) => u != null));
    if (!signedIn) return 0;
    final sub = ref.watch(realtimeEventsProvider).listen((event) {
      if (event is NotificationUnreadCountEvent) state = event.count;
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

  /// Re-reads the count from the server.
  Future<void> refresh() async {
    if (!ref.mounted) return;
    try {
      final count = await ref
          .read(notificationsRepositoryProvider)
          .unreadCount();
      if (ref.mounted) state = count;
    } on AppFailure {
      // Keep the last known value.
    }
  }

  /// Local adjustment after the user read/deleted unread notifications.
  void decrement([int by = 1]) => state = (state - by).clamp(0, 1 << 30);

  /// All read.
  void clear() => state = 0;
}

/// Unread notifications total.
final unreadNotificationsProvider =
    NotifierProvider<UnreadNotificationsNotifier, int>(
      UnreadNotificationsNotifier.new,
    );

/// The notifications list: pagination, realtime insertion, mark read/all
/// read, delete (optimistic with rollback).
class NotificationsNotifier extends PagedNotifier<NotificationView> {
  @override
  PagedState<NotificationView> build() {
    final sub = ref.watch(realtimeEventsProvider).listen((event) {
      if (event is NotificationNewEvent) prepend(event.notification);
    });
    ref.onDispose(() => unawaited(sub.cancel()));
    return super.build();
  }

  NotificationsRepository get _repo =>
      ref.read(notificationsRepositoryProvider);

  @override
  Future<CursorPage<NotificationView>> fetchPage(String? cursor) =>
      _repo.list(cursor: cursor);

  @override
  String idOf(NotificationView item) => item.id;

  /// Marks one notification read. Returns false when the request failed.
  Future<bool> markRead(String id) async {
    final target = state.items.where((n) => n.id == id).firstOrNull;
    if (target == null || target.isRead) return true;
    updateItem(id, (n) => n.copyWith(isRead: true));
    ref.read(unreadNotificationsProvider.notifier).decrement();
    try {
      await _repo.markRead(id);
      return true;
    } on AppFailure {
      if (!ref.mounted) return false;
      updateItem(id, (n) => n.copyWith(isRead: false));
      unawaited(ref.read(unreadNotificationsProvider.notifier).refresh());
      return false;
    }
  }

  /// Marks everything read.
  Future<bool> markAllRead() async {
    final before = state.items;
    state = state.copyWith(
      items: [for (final n in before) n.copyWith(isRead: true)],
    );
    ref.read(unreadNotificationsProvider.notifier).clear();
    try {
      await _repo.markAllRead();
      return true;
    } on AppFailure {
      if (!ref.mounted) return false;
      state = state.copyWith(items: before);
      unawaited(ref.read(unreadNotificationsProvider.notifier).refresh());
      return false;
    }
  }

  /// Deletes a notification (restored when the request fails).
  Future<bool> delete(String id) async {
    final before = state.items;
    final target = before.where((n) => n.id == id).firstOrNull;
    if (target == null) return true;
    removeWhere((n) => n.id == id);
    if (!target.isRead) {
      ref.read(unreadNotificationsProvider.notifier).decrement();
    }
    try {
      await _repo.delete(id);
      return true;
    } on AppFailure {
      if (!ref.mounted) return false;
      state = state.copyWith(items: before);
      unawaited(ref.read(unreadNotificationsProvider.notifier).refresh());
      return false;
    }
  }
}

/// The notifications list.
final notificationsProvider =
    NotifierProvider<NotificationsNotifier, PagedState<NotificationView>>(
      NotificationsNotifier.new,
    );
