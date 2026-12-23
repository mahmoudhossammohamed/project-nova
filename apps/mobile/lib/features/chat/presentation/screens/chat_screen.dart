import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/connectivity/connectivity_service.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/media/local_media_picker.dart';
import 'package:nova_app/core/realtime/connection_indicator.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/relative_time.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/chat/chat_providers.dart';
import 'package:nova_app/features/chat/domain/entities/chat_message.dart';
import 'package:nova_app/features/chat/domain/entities/chat_timeline.dart';
import 'package:nova_app/features/chat/presentation/controllers/chat_controller.dart';
import 'package:nova_app/features/chat/presentation/screens/media_viewer_screen.dart';
import 'package:nova_app/features/chat/presentation/widgets/message_bubble.dart';
import 'package:nova_app/shared/models/conversation_view.dart';
import 'package:nova_app/shared/models/message_view.dart';

/// One conversation: history, composer, receipts, typing and presence.
class ChatScreen extends ConsumerStatefulWidget {
  /// Creates the screen for [conversationId].
  const ChatScreen({required this.conversationId, super.key});

  /// Conversation to show.
  final String conversationId;

  @override
  ConsumerState<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends ConsumerState<ChatScreen> {
  final _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.hasClients && _scroll.position.extentAfter < 400) {
        ref
            .read(chatControllerProvider(widget.conversationId).notifier)
            .loadMore();
      }
    });
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final id = widget.conversationId;
    final detail = ref.watch(conversationDetailProvider(id));
    final chat = ref.watch(chatControllerProvider(id));
    final me = ref.watch(currentUserProvider.select((u) => u?.id));
    final partner = detail.value?.participant;
    final blocked =
        chat.sendBlocked ??
        (detail.error is ForbiddenFailure
            ? detail.error as ForbiddenFailure
            : null);

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: _Header(conversationId: id, participant: partner),
      ),
      body: SafeArea(
        child: Column(
          children: [
            const RealtimeConnectionIndicator(),
            Expanded(child: _body(context, chat, partner, me)),
            if (blocked != null)
              _BlockedBanner(failure: blocked)
            else
              _Composer(conversationId: id),
          ],
        ),
      ),
    );
  }

  Widget _body(
    BuildContext context,
    ChatState chat,
    ConversationParticipant? partner,
    String? me,
  ) {
    final l10n = context.l10n;
    if (!chat.hasLoaded && chat.error != null) {
      return ErrorState(
        failure: chat.error!,
        onRetry: () => ref
            .read(chatControllerProvider(widget.conversationId).notifier)
            .loadFirst(),
      );
    }
    if (!chat.hasLoaded) {
      return const NovaChatSkeleton();
    }
    if (chat.messages.isEmpty) {
      return EmptyState(
        icon: Icons.waving_hand_outlined,
        title: l10n.chatEmptyTitle,
        message: l10n.chatEmptyBody,
      );
    }
    final items = buildTimeline(chat.messages);
    return ListView.builder(
      controller: _scroll,
      reverse: true,
      padding: const EdgeInsets.symmetric(vertical: NovaSpacing.sm),
      itemCount: items.length + (chat.isLoadingMore ? 1 : 0),
      itemBuilder: (context, index) {
        if (index >= items.length) {
          return const Padding(
            padding: EdgeInsets.all(NovaSpacing.lg),
            child: Center(child: CircularProgressIndicator()),
          );
        }
        final item = items[index];
        switch (item) {
          case TimelineDay(:final day):
            return _DaySeparator(day: day);
          case TimelineMessage(:final entry, :final startsGroup):
            return Padding(
              padding: EdgeInsets.only(top: startsGroup ? NovaSpacing.sm : 0),
              child: _row(context, entry, partner, me),
            );
        }
      },
    );
  }

  Widget _row(
    BuildContext context,
    ChatMessage entry,
    ConversationParticipant? partner,
    String? me,
  ) {
    final controller = ref.read(
      chatControllerProvider(widget.conversationId).notifier,
    );
    final isMine = entry.message.senderId == me;
    final bubble = MessageBubble(
      key: ValueKey(entry.key),
      entry: entry,
      isMine: isMine,
      partnerName: partner?.displayName ?? '',
      onRetry: () => controller.retry(entry.key),
      onDiscard: () => controller.discard(entry.key),
      onLongPress: entry.message.isDeleted || entry.isLocal
          ? null
          : () => _showActions(context, entry.message, isMine),
      onOpenMedia: () {
        final media = entry.message.media;
        if (media != null) {
          MediaViewerScreen.open(
            context,
            url: media.url,
            isVideo: entry.message.type == MessageType.video,
          );
        }
      },
      onOpenShared: () => _openShared(context, entry.message),
    );
    if (entry.isLocal || entry.message.isDeleted) return bubble;
    return Dismissible(
      key: ValueKey('swipe-${entry.key}'),
      direction: DismissDirection.startToEnd,
      dismissThresholds: const {DismissDirection.startToEnd: 0.2},
      confirmDismiss: (_) async {
        unawaited(HapticFeedback.selectionClick());
        controller.setReplyTo(entry.message);
        return false;
      },
      background: Align(
        alignment: AlignmentDirectional.centerStart,
        child: Padding(
          padding: const EdgeInsetsDirectional.only(start: NovaSpacing.lg),
          child: Icon(Icons.reply, color: context.colors.primary),
        ),
      ),
      child: bubble,
    );
  }

  void _openShared(BuildContext context, MessageView message) {
    final router = GoRouter.of(context);
    switch (message.type) {
      case MessageType.sharedVideo:
        final video = message.sharedVideo;
        if (video != null) router.push(AppRoutes.video(video.id));
      case MessageType.sharedProject:
        final project = message.sharedProject;
        if (project != null) router.push(AppRoutes.project(project.id));
      case MessageType.sharedProfile:
        final user = message.sharedUser;
        if (user != null) router.push(AppRoutes.user(user.username));
      default:
        break;
    }
  }

  Future<void> _showActions(
    BuildContext context,
    MessageView message,
    bool isMine,
  ) async {
    final l10n = context.l10n;
    final controller = ref.read(
      chatControllerProvider(widget.conversationId).notifier,
    );
    final me = ref.read(currentUserProvider)?.id ?? '';
    final canEveryone = canDeleteForEveryone(
      message,
      currentUserId: me,
      now: ref.read(chatClockProvider)(),
    );
    final action = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      sheetAnimationStyle: NovaMotion.sheet,
      builder: (sheet) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.reply),
              title: Text(l10n.chatActionReply),
              onTap: () => Navigator.pop(sheet, 'reply'),
            ),
            if (message.type == MessageType.text)
              ListTile(
                leading: const Icon(Icons.copy),
                title: Text(l10n.chatActionCopy),
                onTap: () => Navigator.pop(sheet, 'copy'),
              ),
            ListTile(
              leading: const Icon(Icons.delete_outline),
              title: Text(l10n.chatActionDeleteForMe),
              onTap: () => Navigator.pop(sheet, 'me'),
            ),
            if (canEveryone)
              ListTile(
                leading: Icon(
                  Icons.delete_forever_outlined,
                  color: sheet.colors.error,
                ),
                title: Text(l10n.chatActionDeleteForEveryone),
                onTap: () => Navigator.pop(sheet, 'everyone'),
              ),
          ],
        ),
      ),
    );
    if (!mounted) return;
    switch (action) {
      case 'reply':
        controller.setReplyTo(message);
      case 'copy':
        await Clipboard.setData(ClipboardData(text: message.body ?? ''));
      case 'me' || 'everyone':
        final ok = await controller.deleteMessage(
          message,
          action == 'me' ? MessageDeleteScope.me : MessageDeleteScope.everyone,
        );
        if (!ok && context.mounted) {
          ScaffoldMessenger.of(context)
              .showSnackBar(SnackBar(content: Text(l10n.chatDeleteFailed)));
        }
    }
  }
}

class _Header extends ConsumerWidget {
  const _Header({required this.conversationId, required this.participant});

  final String conversationId;
  final ConversationParticipant? participant;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final p = participant;
    if (p == null) return const SizedBox.shrink();
    final typing = ref.watch(
      typingConversationsProvider.select((s) => s.contains(conversationId)),
    );
    final presence = ref.watch(presenceProvider.select((m) => m[p.id]));
    final online = presence?.online ?? p.isOnline;
    final lastSeen = presence?.lastSeenAt ?? p.lastSeenAt;
    final String? subtitle;
    if (typing) {
      subtitle = l10n.chatTyping;
    } else if (online) {
      subtitle = l10n.chatOnline;
    } else if (lastSeen != null) {
      subtitle = l10n.chatLastSeen(formatRelativeTime(l10n, lastSeen));
    } else {
      subtitle = null;
    }
    return InkWell(
      onTap: () => context.push(AppRoutes.user(p.username)),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 48),
        child: Row(
          children: [
            NovaAvatar(
              name: p.displayName,
              imageUrl: p.avatarUrl,
              size: 36,
              isVerified: p.isVerified,
            ),
            const SizedBox(width: NovaSpacing.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text(
                    p.displayName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: context.text.titleMedium,
                  ),
                  if (subtitle != null)
                    Text(
                      subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: context.text.bodySmall?.copyWith(
                        color: typing || online
                            ? context.colors.primary
                            : context.colors.onSurfaceVariant,
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _DaySeparator extends StatelessWidget {
  const _DaySeparator({required this.day});

  final DateTime day;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final diff = today.difference(day).inDays;
    final label = diff == 0
        ? l10n.chatToday
        : diff == 1
        ? l10n.chatYesterday
        : formatDate(l10n, day);
    return Center(
      child: Container(
        margin: const EdgeInsets.symmetric(vertical: NovaSpacing.sm),
        padding: const EdgeInsetsDirectional.symmetric(
          horizontal: NovaSpacing.md,
          vertical: NovaSpacing.xs,
        ),
        decoration: BoxDecoration(
          color: context.colors.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(NovaRadii.full),
        ),
        child: Text(label, style: context.text.labelMedium),
      ),
    );
  }
}

class _BlockedBanner extends StatelessWidget {
  const _BlockedBanner({required this.failure});

  final AppFailure failure;

  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: Container(
      width: double.infinity,
      color: context.colors.errorContainer,
      padding: const EdgeInsets.all(NovaSpacing.lg),
      child: Text(
        context.l10n.chatCannotMessage,
        textAlign: TextAlign.center,
        style: context.text.bodyMedium?.copyWith(
          color: context.colors.onErrorContainer,
        ),
      ),
    ),
  );
}

class _Composer extends ConsumerStatefulWidget {
  const _Composer({required this.conversationId});

  final String conversationId;

  @override
  ConsumerState<_Composer> createState() => _ComposerState();
}

class _ComposerState extends ConsumerState<_Composer> {
  final _text = TextEditingController();
  bool _hasText = false;

  ChatController get _controller =>
      ref.read(chatControllerProvider(widget.conversationId).notifier);

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  void _send() {
    final value = _text.text;
    if (value.trim().isEmpty) return;
    HapticFeedback.lightImpact();
    _text.clear();
    setState(() => _hasText = false);
    _controller.sendText(value);
  }

  Future<void> _attach() async {
    final l10n = context.l10n;
    final choice = await showModalBottomSheet<(bool, LocalMediaSource)>(
      context: context,
      showDragHandle: true,
      sheetAnimationStyle: NovaMotion.sheet,
      builder: (sheet) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: Text(l10n.chatAttachPhoto),
              onTap: () =>
                  Navigator.pop(sheet, (false, LocalMediaSource.gallery)),
            ),
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: Text(l10n.chatAttachCamera),
              onTap: () =>
                  Navigator.pop(sheet, (false, LocalMediaSource.camera)),
            ),
            ListTile(
              leading: const Icon(Icons.video_library_outlined),
              title: Text(l10n.chatAttachVideo),
              onTap: () =>
                  Navigator.pop(sheet, (true, LocalMediaSource.gallery)),
            ),
          ],
        ),
      ),
    );
    if (choice == null || !mounted) return;
    final picker = ref.read(localMediaPickerProvider);
    final picked = choice.$1
        ? await picker.pickVideo(choice.$2)
        : await picker.pickImage(choice.$2);
    if (picked != null && mounted) await _controller.sendMedia(picked);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final reply = ref.watch(
      chatControllerProvider(widget.conversationId).select((s) => s.replyTo),
    );
    final me = ref.watch(currentUserProvider.select((u) => u?.id));
    final partnerName =
        ref
            .watch(conversationDetailProvider(widget.conversationId))
            .value
            ?.participant
            .displayName ??
        '';
    final offline = !(ref.watch(isOnlineProvider).value ?? true);
    return Material(
      color: context.colors.surface,
      elevation: 2,
      child: Padding(
        padding: const EdgeInsetsDirectional.fromSTEB(
          NovaSpacing.sm,
          NovaSpacing.xs,
          NovaSpacing.sm,
          NovaSpacing.xs,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (reply != null)
              Padding(
                padding: const EdgeInsets.only(bottom: NovaSpacing.xs),
                child: ReplyQuote(
                  author: reply.senderId == me ? l10n.chatYou : partnerName,
                  text: messagePreviewText(
                    context,
                    reply.type,
                    reply.body,
                    deleted: reply.isDeleted,
                  ),
                  onClose: () => _controller.setReplyTo(null),
                ),
              ),
            if (offline)
              Text(l10n.chatOfflineHint, style: context.text.labelSmall),
            Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                IconButton(
                  tooltip: l10n.chatAttach,
                  onPressed: _attach,
                  icon: const Icon(Icons.add_circle_outline),
                ),
                Expanded(
                  child: TextField(
                    controller: _text,
                    minLines: 1,
                    maxLines: 5,
                    maxLength: 2000,
                    textInputAction: TextInputAction.newline,
                    keyboardType: TextInputType.multiline,
                    textCapitalization: TextCapitalization.sentences,
                    onChanged: (value) {
                      final has = value.trim().isNotEmpty;
                      if (has != _hasText) setState(() => _hasText = has);
                      _controller.onComposerChanged(value);
                    },
                    decoration: InputDecoration(
                      hintText: l10n.chatComposerHint,
                      counterText: '',
                      isDense: true,
                    ),
                  ),
                ),
                IconButton.filled(
                  tooltip: l10n.chatSend,
                  onPressed: _hasText ? _send : null,
                  icon: const Icon(Icons.send),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
