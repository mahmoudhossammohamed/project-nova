import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/realtime/connection_indicator.dart';
import 'package:nova_app/core/realtime/realtime_providers.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/chat/chat_providers.dart';
import 'package:nova_app/features/inbox/inbox_providers.dart';
import 'package:nova_app/features/inbox/presentation/widgets/conversation_tile.dart';
import 'package:nova_app/features/notifications/presentation/controllers/notifications_controller.dart';
import 'package:nova_app/features/stories/presentation/widgets/stories_tray.dart';
import 'package:nova_app/shared/models/conversation_view.dart';

/// The **Inbox** tab: stories tray, notifications entry and conversations.
class InboxScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const InboxScreen({super.key});

  @override
  ConsumerState<InboxScreen> createState() => _InboxScreenState();
}

class _InboxScreenState extends ConsumerState<InboxScreen> {
  Timer? _debounce;
  final _search = TextEditingController();

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  void _onQuery(String value) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), () {
      ref.read(inboxQueryProvider.notifier).setQuery(value);
    });
  }

  void _clearSearch() {
    _debounce?.cancel();
    _search.clear();
    ref.read(inboxQueryProvider.notifier).setQuery('');
  }

  Future<void> _confirmDelete(ConversationView conversation) async {
    final l10n = context.l10n;
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: Text(
          l10n.inboxDeleteTitle(conversation.participant.displayName),
        ),
        content: Text(l10n.inboxDeleteBody),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(d, false),
            child: Text(l10n.commonCancel),
          ),
          TextButton(
            onPressed: () => Navigator.pop(d, true),
            child: Text(l10n.inboxDeleteConversation),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    final done = await ref
        .read(conversationsProvider.notifier)
        .delete(conversation.id);
    if (!done && mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(l10n.inboxDeleteFailed)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final state = ref.watch(conversationsProvider);
    final notifier = ref.read(conversationsProvider.notifier);
    final query = ref.watch(inboxQueryProvider);
    final me = ref.watch(currentUserProvider.select((user) => user?.id));
    final unreadNotifications = ref.watch(unreadNotificationsProvider);
    // Kept alive here; each row selects its own entry, so a presence or
    // typing change redraws one row instead of the whole screen.
    ref
      ..listen(typingConversationsProvider, (_, _) {})
      ..listen(presenceProvider, (_, _) {});

    ref.listen(conversationsProvider.select((s) => s.items), (_, items) {
      final ids = {for (final c in items.take(100)) c.participant.id};
      if (ids.isNotEmpty) {
        ref.read(realtimeClientProvider).watchPresence(ids);
      }
    });

    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.bottomBarInbox),
        actions: [
          IconButton(
            tooltip: unreadNotifications > 0
                ? '${l10n.notifTitle}, ${l10n.inboxBadgeSemantics(unreadNotifications)}'
                : l10n.notifTitle,
            onPressed: () => context.push(AppRoutes.notifications),
            icon: Badge(
              isLabelVisible: unreadNotifications > 0,
              label: Text(
                unreadNotifications > 99 ? '99+' : '$unreadNotifications',
              ),
              child: const Icon(Icons.notifications_outlined),
            ),
          ),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            const RealtimeConnectionIndicator(),
            Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(
                NovaSpacing.lg,
                NovaSpacing.sm,
                NovaSpacing.lg,
                NovaSpacing.xs,
              ),
              child: TextField(
                controller: _search,
                onChanged: _onQuery,
                textInputAction: TextInputAction.search,
                decoration: InputDecoration(
                  hintText: l10n.inboxSearchHint,
                  prefixIcon: const Icon(Icons.search),
                  isDense: true,
                ),
              ),
            ),
            const StoriesTray(),
            Expanded(
              child: PagedListView<ConversationView>(
                state: state,
                onRefresh: notifier.refresh,
                onLoadMore: notifier.loadMore,
                onRetry: notifier.retry,
                empty: EmptyState(
                  icon: Icons.forum_outlined,
                  title: query.isEmpty
                      ? l10n.inboxEmptyTitle
                      : l10n.inboxNoResultsTitle,
                  message: query.isEmpty
                      ? l10n.inboxEmptyBody
                      : l10n.inboxNoResultsBody,
                  actionLabel: query.isEmpty
                      ? l10n.emptyFindPeople
                      : l10n.searchClearField,
                  onAction: query.isEmpty
                      ? () => context.push(AppRoutes.search)
                      : _clearSearch,
                ),
                itemBuilder: (context, c, index) => Dismissible(
                  key: ValueKey('conv-${c.id}'),
                  confirmDismiss: (_) async {
                    await _confirmDelete(c);
                    return false;
                  },
                  background: _swipeBackground(context, start: true),
                  secondaryBackground: _swipeBackground(context, start: false),
                  child: Consumer(
                    builder: (context, ref, _) => ConversationTile(
                      conversation: c,
                      currentUserId: me,
                      isOnline:
                          ref.watch(
                            presenceProvider.select(
                              (p) => p[c.participant.id]?.online,
                            ),
                          ) ??
                          c.participant.isOnline,
                      isTyping: ref.watch(
                        typingConversationsProvider.select(
                          (ids) => ids.contains(c.id),
                        ),
                      ),
                      onTap: () => context.push(AppRoutes.chat(c.id)),
                      onDelete: () => _confirmDelete(c),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _swipeBackground(BuildContext context, {required bool start}) {
    final colors = Theme.of(context).colorScheme;
    return Container(
      color: colors.errorContainer,
      alignment: start
          ? AlignmentDirectional.centerStart
          : AlignmentDirectional.centerEnd,
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: NovaSpacing.lg,
      ),
      child: Icon(Icons.delete_outline, color: colors.onErrorContainer),
    );
  }
}
