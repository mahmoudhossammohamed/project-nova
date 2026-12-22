import 'package:flutter/semantics.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/relative_time.dart';
import 'package:nova_app/features/chat/presentation/widgets/message_bubble.dart';
import 'package:nova_app/shared/models/conversation_view.dart';

/// One inbox row: avatar with online dot, name, last-message preview (or
/// "typing…"), time and unread badge. Long press / swipe deletes.
class ConversationTile extends StatelessWidget {
  /// Creates the tile.
  const ConversationTile({
    required this.conversation,
    required this.currentUserId,
    required this.isOnline,
    required this.isTyping,
    required this.onTap,
    required this.onDelete,
    super.key,
  });

  /// Conversation.
  final ConversationView conversation;

  /// Signed-in user (to prefix "You:").
  final String? currentUserId;

  /// Partner is online right now.
  final bool isOnline;

  /// Partner is typing.
  final bool isTyping;

  /// Opens the chat.
  final VoidCallback onTap;

  /// Requests deletion (the caller confirms).
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = context.colors;
    final p = conversation.participant;
    final last = conversation.lastMessage;
    final unread = conversation.unreadCount;
    final String preview;
    if (isTyping) {
      preview = l10n.chatTyping;
    } else if (last == null) {
      preview = '';
    } else {
      final text = messagePreviewText(
        context,
        last.type,
        last.body,
        deleted: last.isDeleted,
      );
      preview = last.senderId == currentUserId
          ? l10n.inboxYouPrefix(text)
          : text;
    }
    final time = formatRelativeTime(
      l10n,
      last?.createdAt ?? conversation.updatedAt,
    );
    final bold = unread > 0;
    return Semantics(
      container: true,
      button: true,
      label:
          '${p.displayName}. $preview. $time.'
          '${unread > 0 ? ' ${l10n.inboxBadgeSemantics(unread)}' : ''}'
          '${isOnline ? ' ${l10n.chatOnline}' : ''}',
      excludeSemantics: true,
      onLongPress: onDelete,
      customSemanticsActions: {
        CustomSemanticsAction(label: l10n.inboxDeleteConversation): onDelete,
      },
      child: InkWell(
        onTap: onTap,
        onLongPress: onDelete,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 72),
          child: Padding(
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: NovaSpacing.lg,
              vertical: NovaSpacing.sm,
            ),
            child: Row(
              children: [
                Stack(
                  clipBehavior: Clip.none,
                  children: [
                    NovaAvatar(
                      name: p.displayName,
                      imageUrl: p.avatarUrl,
                      size: 52,
                    ),
                    if (isOnline)
                      PositionedDirectional(
                        end: 0,
                        bottom: 0,
                        child: Container(
                          key: const ValueKey('online-dot'),
                          width: 14,
                          height: 14,
                          decoration: BoxDecoration(
                            color: Colors.green,
                            shape: BoxShape.circle,
                            border: Border.all(color: colors.surface, width: 2),
                          ),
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
                        p.displayName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: context.text.titleSmall?.copyWith(
                          fontWeight: bold ? FontWeight.w700 : null,
                        ),
                      ),
                      Text(
                        preview,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: context.text.bodyMedium?.copyWith(
                          color: isTyping
                              ? colors.primary
                              : (bold
                                    ? colors.onSurface
                                    : colors.onSurfaceVariant),
                          fontWeight: bold ? FontWeight.w600 : null,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: NovaSpacing.sm),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      time,
                      style: context.text.labelSmall?.copyWith(
                        color: colors.onSurfaceVariant,
                      ),
                    ),
                    const SizedBox(height: NovaSpacing.xs),
                    if (unread > 0)
                      Container(
                        key: const ValueKey('unread-badge'),
                        constraints: const BoxConstraints(minWidth: 20),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: colors.primary,
                          borderRadius: BorderRadius.circular(NovaRadii.full),
                        ),
                        child: Text(
                          unread > 99 ? '99+' : '$unread',
                          textAlign: TextAlign.center,
                          style: context.text.labelSmall?.copyWith(
                            color: colors.onPrimary,
                          ),
                        ),
                      )
                    else
                      const SizedBox(height: 18),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
