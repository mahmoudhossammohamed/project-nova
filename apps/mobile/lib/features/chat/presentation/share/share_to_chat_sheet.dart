import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/chat/chat_providers.dart';
import 'package:nova_app/features/chat/presentation/controllers/chat_controller.dart';
import 'package:nova_app/features/inbox/inbox_providers.dart';
import 'package:nova_app/shared/models/message_view.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';

/// What is being shared into a chat.
sealed class ShareEntity {
  const ShareEntity();
}

/// A video (`SHARED_VIDEO`).
final class ShareVideo extends ShareEntity {
  /// Shares the video [videoId].
  const ShareVideo(this.videoId);

  /// Video id.
  final String videoId;
}

/// A project (`SHARED_PROJECT`).
final class ShareProject extends ShareEntity {
  /// Shares the project [projectId].
  const ShareProject(this.projectId);

  /// Project id.
  final String projectId;
}

/// A profile (`SHARED_PROFILE`).
final class ShareProfile extends ShareEntity {
  /// Shares the profile of [userId].
  const ShareProfile(this.userId);

  /// User id.
  final String userId;
}

/// Builds the `message:send` payload of [entity] for a conversation.
SendMessagePayload sharePayload(
  ShareEntity entity, {
  required String conversationId,
  required String clientMessageId,
}) => switch (entity) {
  ShareVideo(:final videoId) => SendMessagePayload(
    conversationId: conversationId,
    clientMessageId: clientMessageId,
    type: MessageType.sharedVideo,
    sharedVideoId: videoId,
  ),
  ShareProject(:final projectId) => SendMessagePayload(
    conversationId: conversationId,
    clientMessageId: clientMessageId,
    type: MessageType.sharedProject,
    sharedProjectId: projectId,
  ),
  ShareProfile(:final userId) => SendMessagePayload(
    conversationId: conversationId,
    clientMessageId: clientMessageId,
    type: MessageType.sharedProfile,
    sharedUserId: userId,
  ),
};

/// Shows the "send to…" sheet (recent conversations or a user search) and
/// sends [entity] as a shared card. Reusable by any feature:
///
/// ```dart
/// await showShareToChatSheet(context, const ShareVideo('vid_1'));
/// ```
///
/// Resolves `true` when the message was sent.
Future<bool> showShareToChatSheet(
  BuildContext context,
  ShareEntity entity,
) async {
  final sent = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    useSafeArea: true,
    sheetAnimationStyle: NovaMotion.sheet,
    builder: (_) => _ShareSheet(entity: entity),
  );
  return sent ?? false;
}

final _shareUserSearchProvider = FutureProvider.autoDispose
    .family<List<UserSummary>, String>((ref, q) async {
      if (q.trim().length < 2) return const [];
      final body = await ref
          .watch(apiClientProvider)
          .get('/search', query: {'type': 'users', 'q': q.trim(), 'limit': 20});
      return CursorPage.fromJson(body, UserSummary.fromJson).items;
    });

class _ShareSheet extends ConsumerStatefulWidget {
  const _ShareSheet({required this.entity});

  final ShareEntity entity;

  @override
  ConsumerState<_ShareSheet> createState() => _ShareSheetState();
}

class _ShareSheetState extends ConsumerState<_ShareSheet> {
  final _search = TextEditingController();
  String _query = '';
  bool _sending = false;

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _send({String? conversationId, String? userId}) async {
    if (_sending) return;
    unawaited(HapticFeedback.lightImpact());
    setState(() => _sending = true);
    final l10n = context.l10n;
    final messenger = ScaffoldMessenger.maybeOf(context);
    final navigator = Navigator.of(context);
    var ok = false;
    try {
      final id =
          conversationId ??
          (await ref.read(chatRepositoryProvider).conversationWithUser(userId!))
              .id;
      await ref
          .read(messageSenderProvider)
          .send(
            sharePayload(
              widget.entity,
              conversationId: id,
              clientMessageId: ref.read(clientMessageIdGeneratorProvider)(),
            ),
          );
      ok = true;
    } on AppFailure catch (failure) {
      messenger?.showSnackBar(
        SnackBar(
          content: Text(
            failure is ForbiddenFailure
                ? l10n.chatCannotMessage
                : l10n.shareFailed,
          ),
        ),
      );
    }
    if (ok) messenger?.showSnackBar(SnackBar(content: Text(l10n.shareSent)));
    if (mounted) {
      if (ok) {
        navigator.pop(true);
      } else {
        setState(() => _sending = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final conversations = ref.watch(conversationsProvider);
    final users = ref.watch(_shareUserSearchProvider(_query));
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.7,
        child: Column(
          children: [
            Padding(
              padding: NovaSpacing.page,
              child: TextField(
                controller: _search,
                onChanged: (v) => setState(() => _query = v),
                decoration: InputDecoration(
                  prefixIcon: const Icon(Icons.search),
                  hintText: l10n.shareSearchHint,
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsetsDirectional.all(NovaSpacing.md),
              child: Align(
                alignment: AlignmentDirectional.centerStart,
                child: Text(l10n.shareSendTo, style: context.text.titleSmall),
              ),
            ),
            if (_sending) const LinearProgressIndicator(),
            Expanded(
              child: _query.trim().length >= 2
                  ? AsyncValueView<List<UserSummary>>(
                      value: users,
                      skeleton: const NovaSkeletonList(itemCount: 5),
                      onRetry: () =>
                          ref.invalidate(_shareUserSearchProvider(_query)),
                      data: (list) => list.isEmpty
                          ? EmptyState(
                              icon: Icons.person_search_outlined,
                              title: l10n.shareNoResults,
                              actionLabel: l10n.searchClearField,
                              onAction: () {
                                _search.clear();
                                setState(() => _query = '');
                              },
                            )
                          : ListView(
                              children: [
                                for (final u in list)
                                  _Tile(
                                    name: u.displayName,
                                    subtitle: '@${u.username}',
                                    avatarUrl: u.avatarUrl,
                                    onTap: () => _send(userId: u.id),
                                  ),
                              ],
                            ),
                    )
                  : ListView(
                      children: [
                        for (final c in conversations.items)
                          _Tile(
                            name: c.participant.displayName,
                            subtitle: '@${c.participant.username}',
                            avatarUrl: c.participant.avatarUrl,
                            onTap: () => _send(conversationId: c.id),
                          ),
                        if (conversations.items.isEmpty &&
                            conversations.hasLoaded)
                          Padding(
                            padding: const EdgeInsets.all(NovaSpacing.xl),
                            child: Text(
                              l10n.shareSearchPeopleHint,
                              textAlign: TextAlign.center,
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

class _Tile extends StatelessWidget {
  const _Tile({
    required this.name,
    required this.subtitle,
    required this.onTap,
    this.avatarUrl,
  });

  final String name;
  final String subtitle;
  final String? avatarUrl;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => ListTile(
    minTileHeight: 56,
    leading: NovaAvatar(name: name, imageUrl: avatarUrl),
    title: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis),
    subtitle: Text(subtitle),
    onTap: onTap,
  );
}
