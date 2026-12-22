import 'dart:io';

import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/chat/domain/entities/chat_message.dart';
import 'package:nova_app/shared/models/message_view.dart';

/// Short text describing a message (reply quotes, conversation previews).
String messagePreviewText(
  BuildContext context,
  MessageType type,
  String? body, {
  bool deleted = false,
}) {
  final l10n = context.l10n;
  if (deleted) return l10n.chatMessageDeleted;
  return switch (type) {
    MessageType.text || MessageType.unknown =>
      (body == null || body.isEmpty) ? l10n.chatUnsupportedMessage : body,
    MessageType.image => l10n.chatPreviewPhoto,
    MessageType.video => l10n.chatPreviewVideo,
    MessageType.sharedVideo => l10n.chatPreviewSharedVideo,
    MessageType.sharedProject => l10n.chatPreviewSharedProject,
    MessageType.sharedProfile => l10n.chatPreviewSharedProfile,
  };
}

/// Sent / delivered / read ticks (or clock / error while local).
class MessageStatusTicks extends StatelessWidget {
  /// Creates the ticks.
  const MessageStatusTicks({
    required this.status,
    this.sendState = SendState.sent,
    super.key,
  });

  /// Server status.
  final MessageStatus status;

  /// Local send state.
  final SendState sendState;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = context.colors;
    final (IconData icon, Color color, String label) = switch (sendState) {
      SendState.sending => (
        Icons.schedule,
        colors.onSurfaceVariant,
        l10n.chatStatusSending,
      ),
      SendState.queued => (
        Icons.schedule_send,
        colors.onSurfaceVariant,
        l10n.chatStatusQueued,
      ),
      SendState.failed => (
        Icons.error_outline,
        colors.error,
        l10n.chatStatusFailed,
      ),
      SendState.sent => switch (status) {
        MessageStatus.sent => (
          Icons.check,
          colors.onSurfaceVariant,
          l10n.chatStatusSent,
        ),
        MessageStatus.delivered => (
          Icons.done_all,
          colors.onSurfaceVariant,
          l10n.chatStatusDelivered,
        ),
        MessageStatus.read => (
          Icons.done_all,
          colors.primary,
          l10n.chatStatusRead,
        ),
      },
    };
    return Semantics(
      label: label,
      child: ExcludeSemantics(child: Icon(icon, size: 14, color: color)),
    );
  }
}

/// Quoted message shown above a reply (and in the composer).
class ReplyQuote extends StatelessWidget {
  /// Creates the quote.
  const ReplyQuote({
    required this.author,
    required this.text,
    this.onTap,
    this.onClose,
    super.key,
  });

  /// Who wrote the quoted message.
  final String author;

  /// Preview text.
  final String text;

  /// Jump to the quoted message.
  final VoidCallback? onTap;

  /// Shows a close button (composer).
  final VoidCallback? onClose;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return Semantics(
      label: context.l10n.chatReplyingTo(author),
      child: InkWell(
        onTap: onTap,
        borderRadius: NovaRadii.smAll,
        child: Container(
          padding: const EdgeInsetsDirectional.fromSTEB(
            NovaSpacing.sm,
            NovaSpacing.xs,
            NovaSpacing.xs,
            NovaSpacing.xs,
          ),
          decoration: BoxDecoration(
            color: colors.onSurface.withValues(alpha: 0.06),
            borderRadius: NovaRadii.smAll,
            border: BorderDirectional(
              start: BorderSide(color: colors.primary, width: 3),
            ),
          ),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      author,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: context.text.labelMedium?.copyWith(
                        color: colors.primary,
                      ),
                    ),
                    Text(
                      text,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: context.text.bodySmall,
                    ),
                  ],
                ),
              ),
              if (onClose != null)
                IconButton(
                  tooltip: context.l10n.chatCancelReply,
                  onPressed: onClose,
                  icon: const Icon(Icons.close, size: 18),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// One chat bubble.
class MessageBubble extends StatelessWidget {
  /// Creates the bubble.
  const MessageBubble({
    required this.entry,
    required this.isMine,
    required this.partnerName,
    super.key,
    this.onRetry,
    this.onDiscard,
    this.onLongPress,
    this.onOpenMedia,
    this.onOpenShared,
    this.onQuoteTap,
  });

  /// Message plus local send state.
  final ChatMessage entry;

  /// Sent by the current user.
  final bool isMine;

  /// Partner display name (reply-quote author).
  final String partnerName;

  /// Retry a failed message.
  final VoidCallback? onRetry;

  /// Discard a failed message.
  final VoidCallback? onDiscard;

  /// Long press (actions menu).
  final VoidCallback? onLongPress;

  /// Open the image/video viewer.
  final VoidCallback? onOpenMedia;

  /// Open the shared video/project/profile.
  final VoidCallback? onOpenShared;

  /// Jump to the quoted message.
  final VoidCallback? onQuoteTap;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final message = entry.message;
    final bubbleColor = isMine
        ? colors.primaryContainer
        : colors.surfaceContainerHighest;
    final foreground = isMine ? colors.onPrimaryContainer : colors.onSurface;
    final time = DateFormat.jm(context.l10n.localeName)
        .format(message.createdAt.toLocal());
    final reply = message.replyTo;

    return Align(
      alignment: isMine
          ? AlignmentDirectional.centerEnd
          : AlignmentDirectional.centerStart,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: MediaQuery.sizeOf(context).width * 0.78,
        ),
        child: GestureDetector(
          onLongPress: onLongPress,
          child: Container(
            margin: const EdgeInsetsDirectional.symmetric(
              horizontal: NovaSpacing.md,
              vertical: NovaSpacing.xxs,
            ),
            padding: const EdgeInsets.all(NovaSpacing.sm),
            decoration: BoxDecoration(
              color: bubbleColor,
              borderRadius: BorderRadiusDirectional.only(
                topStart: const Radius.circular(NovaRadii.md),
                topEnd: const Radius.circular(NovaRadii.md),
                bottomStart: Radius.circular(isMine ? NovaRadii.md : 4),
                bottomEnd: Radius.circular(isMine ? 4 : NovaRadii.md),
              ),
            ),
            child: DefaultTextStyle.merge(
              style: TextStyle(color: foreground),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (reply != null && !message.isDeleted)
                    Padding(
                      padding: const EdgeInsetsDirectional.only(
                        bottom: NovaSpacing.xs,
                      ),
                      child: ReplyQuote(
                        author: reply.senderId == message.senderId
                            ? (isMine ? context.l10n.chatYou : partnerName)
                            : (isMine ? partnerName : context.l10n.chatYou),
                        text: messagePreviewText(
                          context,
                          reply.type,
                          reply.bodyPreview,
                        ),
                        onTap: onQuoteTap,
                      ),
                    ),
                  _content(context, foreground),
                  const SizedBox(height: NovaSpacing.xxs),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      Text(
                        time,
                        style: context.text.labelSmall?.copyWith(
                          color: foreground.withValues(alpha: 0.7),
                        ),
                      ),
                      if (isMine && !message.isDeleted) ...[
                        const SizedBox(width: NovaSpacing.xs),
                        MessageStatusTicks(
                          status: message.status,
                          sendState: entry.sendState,
                        ),
                      ],
                    ],
                  ),
                  if (entry.sendState == SendState.failed ||
                      entry.sendState == SendState.queued)
                    _failureRow(context),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _failureRow(BuildContext context) {
    final l10n = context.l10n;
    final failed = entry.sendState == SendState.failed;
    return Wrap(
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        Text(
          failed ? l10n.chatSendFailed : l10n.chatWaitingForNetwork,
          style: context.text.labelSmall?.copyWith(
            color: failed ? context.colors.error : null,
          ),
        ),
        TextButton(
          onPressed: onRetry,
          style: TextButton.styleFrom(
            minimumSize: const Size(48, 48),
            tapTargetSize: MaterialTapTargetSize.padded,
          ),
          child: Text(l10n.chatRetry),
        ),
        if (failed && onDiscard != null)
          TextButton(
            onPressed: onDiscard,
            style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
            child: Text(l10n.chatDiscard),
          ),
      ],
    );
  }

  Widget _content(BuildContext context, Color foreground) {
    final l10n = context.l10n;
    final message = entry.message;
    if (message.isDeleted) {
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.block, size: 16, color: foreground.withValues(alpha: 0.7)),
          const SizedBox(width: NovaSpacing.xs),
          Flexible(
            child: Text(
              l10n.chatMessageDeleted,
              style: context.text.bodyMedium?.copyWith(
                fontStyle: FontStyle.italic,
                color: foreground.withValues(alpha: 0.7),
              ),
            ),
          ),
        ],
      );
    }
    switch (message.type) {
      case MessageType.text:
        return Text(message.body ?? '', style: context.text.bodyMedium);
      case MessageType.image:
      case MessageType.video:
        return _MediaContent(entry: entry, onTap: onOpenMedia);
      case MessageType.sharedVideo:
        final video = message.sharedVideo;
        return _SharedCard(
          icon: Icons.play_circle_outline,
          imageUrl: video?.playback.thumbnailUrl,
          title: video == null
              ? null
              : (video.caption.isEmpty
                    ? video.author.displayName
                    : video.caption),
          subtitle: video == null ? null : '@${video.author.username}',
          kind: l10n.chatPreviewSharedVideo,
          onTap: video == null ? null : onOpenShared,
        );
      case MessageType.sharedProject:
        final project = message.sharedProject;
        return _SharedCard(
          icon: Icons.folder_outlined,
          imageUrl: project?.coverUrl,
          title: project?.name,
          subtitle: project?.ownerName,
          kind: l10n.chatPreviewSharedProject,
          onTap: project == null ? null : onOpenShared,
        );
      case MessageType.sharedProfile:
        final user = message.sharedUser;
        return _SharedCard(
          icon: Icons.person_outline,
          imageUrl: user?.avatarUrl,
          title: user?.displayName,
          subtitle: user == null ? null : '@${user.username}',
          kind: l10n.chatPreviewSharedProfile,
          onTap: user == null ? null : onOpenShared,
        );
      case MessageType.unknown:
        return Text(
          l10n.chatUnsupportedMessage,
          style: context.text.bodyMedium?.copyWith(fontStyle: FontStyle.italic),
        );
    }
  }
}

class _MediaContent extends StatelessWidget {
  const _MediaContent({required this.entry, this.onTap});

  final ChatMessage entry;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final message = entry.message;
    final isVideo = message.type == MessageType.video;
    final media = message.media;
    final local = entry.attachment;
    final progress = entry.uploadProgress;
    final uploading = entry.sendState == SendState.sending && local != null;
    final ratio = (media?.width != null && media?.height != null)
        ? (media!.width! / media.height!).clamp(0.6, 1.8)
        : 1.0;
    final Widget image;
    if (media != null) {
      image = NovaNetworkImage(
        url: media.thumbnailUrl ?? (isVideo ? '' : media.url),
      );
    } else if (local != null && !local.isVideo) {
      image = Image.file(File(local.path), fit: BoxFit.cover);
    } else {
      image = ColoredBox(color: context.colors.surfaceContainerHigh);
    }
    return Semantics(
      button: onTap != null,
      label: isVideo ? context.l10n.chatOpenVideo : context.l10n.chatOpenPhoto,
      child: InkWell(
        onTap: onTap,
        borderRadius: NovaRadii.smAll,
        child: ClipRRect(
          borderRadius: NovaRadii.smAll,
          child: AspectRatio(
            aspectRatio: ratio.toDouble(),
            child: Stack(
              fit: StackFit.expand,
              children: [
                image,
                if (isVideo && !uploading)
                  const Center(
                    child: Icon(
                      Icons.play_circle_fill,
                      size: 44,
                      color: Colors.white,
                    ),
                  ),
                if (uploading)
                  ColoredBox(
                    color: Colors.black38,
                    child: Center(
                      child: CircularProgressIndicator(
                        value: progress == 0 ? null : progress,
                        color: Colors.white,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _SharedCard extends StatelessWidget {
  const _SharedCard({
    required this.icon,
    required this.kind,
    this.imageUrl,
    this.title,
    this.subtitle,
    this.onTap,
  });

  final IconData icon;
  final String kind;
  final String? imageUrl;
  final String? title;
  final String? subtitle;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    final unavailable = title == null;
    return Semantics(
      button: onTap != null,
      label: unavailable ? context.l10n.chatSharedUnavailable : '$kind: $title',
      child: InkWell(
        onTap: onTap,
        borderRadius: NovaRadii.smAll,
        child: Container(
          constraints: const BoxConstraints(minHeight: 56),
          decoration: BoxDecoration(
            color: colors.surface,
            borderRadius: NovaRadii.smAll,
            border: Border.all(color: colors.outlineVariant),
          ),
          child: Row(
            children: [
              SizedBox(
                width: 64,
                height: 64,
                child: ClipRRect(
                  borderRadius: const BorderRadiusDirectional.horizontal(
                    start: Radius.circular(NovaRadii.sm),
                  ),
                  child: (imageUrl != null && !unavailable)
                      ? NovaNetworkImage(url: imageUrl!)
                      : ColoredBox(
                          color: colors.surfaceContainerHigh,
                          child: Icon(
                            unavailable ? Icons.visibility_off_outlined : icon,
                            color: colors.onSurfaceVariant,
                          ),
                        ),
                ),
              ),
              const SizedBox(width: NovaSpacing.sm),
              Expanded(
                child: Padding(
                  padding: const EdgeInsetsDirectional.only(
                    end: NovaSpacing.sm,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        unavailable
                            ? context.l10n.chatSharedUnavailable
                            : title!,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: context.text.labelLarge,
                      ),
                      Text(
                        subtitle ?? kind,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: context.text.bodySmall?.copyWith(
                          color: colors.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
