import 'package:flutter/semantics.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/relative_time.dart';
import 'package:nova_app/features/notifications/domain/notification_target.dart';
import 'package:nova_app/features/notifications/presentation/controllers/notifications_controller.dart';
import 'package:nova_app/shared/models/notification_view.dart';

/// The notification center.
class NotificationsScreen extends ConsumerWidget {
  /// Creates the screen.
  const NotificationsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final state = ref.watch(notificationsProvider);
    final notifier = ref.read(notificationsProvider.notifier);
    final unread = ref.watch(unreadNotificationsProvider);
    final markAllRead = unread == 0 ? null : notifier.markAllRead;
    // A small phone or large text would squeeze the title to "N…".
    final compact =
        MediaQuery.sizeOf(context).width < 360 ||
        MediaQuery.textScalerOf(context).scale(1) >
            NovaSizes.maxChromeTextScale;
    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.notifTitle),
        actions: [
          if (compact)
            IconButton(
              tooltip: l10n.notifMarkAllRead,
              onPressed: markAllRead,
              icon: const Icon(Icons.done_all_rounded),
            )
          else
            TextButton(
              onPressed: markAllRead,
              style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
              child: Text(l10n.notifMarkAllRead),
            ),
        ],
      ),
      body: SafeArea(
        child: PagedListView<NotificationView>(
          state: state,
          onRefresh: notifier.refresh,
          onLoadMore: notifier.loadMore,
          onRetry: notifier.retry,
          empty: EmptyState(
            icon: Icons.notifications_none,
            title: l10n.notifEmptyTitle,
            message: l10n.notifEmptyBody,
            actionLabel: l10n.feedRefresh,
            onAction: notifier.refresh,
          ),
          itemBuilder: (context, item, index) => NotificationTile(
            key: ValueKey(item.id),
            notification: item,
            onTap: () {
              notifier.markRead(item.id);
              final location = notificationLocation(item);
              if (location != null) context.push(location);
            },
            onDelete: () => notifier.delete(item.id),
          ),
        ),
      ),
    );
  }
}

/// Icon and tint of a notification group.
(IconData, Color) notificationStyle(
  BuildContext context,
  NotificationGroup group,
) {
  final c = context.colors;
  return switch (group) {
    NotificationGroup.likes => (Icons.favorite, c.error),
    NotificationGroup.comments => (Icons.chat_bubble, c.primary),
    NotificationGroup.followers => (Icons.person_add, c.tertiary),
    NotificationGroup.mentions => (Icons.alternate_email, c.secondary),
    NotificationGroup.messages => (Icons.mail, c.primary),
    NotificationGroup.projects => (Icons.folder, c.tertiary),
    NotificationGroup.system => (Icons.campaign, c.onSurfaceVariant),
  };
}

/// Localised sentence of a notification.
String notificationText(BuildContext context, NotificationView n) {
  final l10n = context.l10n;
  final who = n.actor?.displayName ?? l10n.notifSomeone;
  return switch (n.type) {
    NotificationType.newFollower => l10n.notifNewFollower(who),
    NotificationType.followRequest => l10n.notifFollowRequest(who),
    NotificationType.followRequestAccepted => l10n.notifFollowAccepted(who),
    NotificationType.videoLike => l10n.notifVideoLike(who),
    NotificationType.comment => l10n.notifComment(who),
    NotificationType.commentReply => l10n.notifCommentReply(who),
    NotificationType.commentLike => l10n.notifCommentLike(who),
    NotificationType.mention => l10n.notifMention(who),
    NotificationType.message => l10n.notifMessage(who),
    NotificationType.projectLike => l10n.notifProjectLike(who),
    NotificationType.videoPublished => l10n.notifVideoPublished,
    NotificationType.moderation => l10n.notifModeration,
    NotificationType.verification => l10n.notifVerification,
    NotificationType.system || NotificationType.unknown => l10n.notifSystem,
  };
}

/// One row; unread rows are tinted and carry a dot.
class NotificationTile extends StatelessWidget {
  /// Creates the tile.
  const NotificationTile({
    required this.notification,
    required this.onTap,
    required this.onDelete,
    super.key,
  });

  /// Notification.
  final NotificationView notification;

  /// Row tap.
  final VoidCallback onTap;

  /// Swipe/delete action.
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = context.colors;
    final (icon, tint) = notificationStyle(context, groupOf(notification.type));
    final actor = notification.actor;
    final text = notificationText(context, notification);
    final time = formatRelativeTime(l10n, notification.createdAt);
    return Dismissible(
      key: ValueKey('dismiss-${notification.id}'),
      onDismissed: (_) => onDelete(),
      background: Container(
        color: colors.errorContainer,
        alignment: AlignmentDirectional.centerStart,
        padding: const EdgeInsetsDirectional.only(start: NovaSpacing.lg),
        child: Icon(Icons.delete_outline, color: colors.onErrorContainer),
      ),
      secondaryBackground: Container(
        color: colors.errorContainer,
        alignment: AlignmentDirectional.centerEnd,
        padding: const EdgeInsetsDirectional.only(end: NovaSpacing.lg),
        child: Icon(Icons.delete_outline, color: colors.onErrorContainer),
      ),
      child: Semantics(
        label:
            '${notification.isRead ? '' : '${l10n.notifUnread}. '}$text. $time',
        button: true,
        excludeSemantics: true,
        onLongPress: onDelete,
        customSemanticsActions: {
          CustomSemanticsAction(label: l10n.notifDelete): onDelete,
        },
        child: Material(
          color: notification.isRead
              ? Colors.transparent
              : colors.primaryContainer.withValues(alpha: 0.35),
          child: InkWell(
            onTap: onTap,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 64),
              child: Padding(
                padding: const EdgeInsetsDirectional.symmetric(
                  horizontal: NovaSpacing.lg,
                  vertical: NovaSpacing.md,
                ),
                child: Row(
                  children: [
                    Stack(
                      clipBehavior: Clip.none,
                      children: [
                        NovaAvatar(
                          name: actor?.displayName ?? '?',
                          imageUrl: actor?.avatarUrl,
                          size: 44,
                        ),
                        PositionedDirectional(
                          end: -4,
                          bottom: -4,
                          child: CircleAvatar(
                            radius: 10,
                            backgroundColor: colors.surface,
                            child: Icon(icon, size: 14, color: tint),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(width: NovaSpacing.md),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            text,
                            maxLines: 3,
                            overflow: TextOverflow.ellipsis,
                            style: context.text.bodyMedium?.copyWith(
                              fontWeight: notification.isRead
                                  ? FontWeight.w400
                                  : FontWeight.w600,
                            ),
                          ),
                          Text(
                            time,
                            style: context.text.bodySmall?.copyWith(
                              color: colors.onSurfaceVariant,
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (!notification.isRead)
                      Container(
                        width: 10,
                        height: 10,
                        margin: const EdgeInsetsDirectional.only(
                          start: NovaSpacing.sm,
                        ),
                        decoration: BoxDecoration(
                          color: colors.primary,
                          shape: BoxShape.circle,
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
