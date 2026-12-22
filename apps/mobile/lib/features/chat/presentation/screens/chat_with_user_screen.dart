import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/features/chat/chat_providers.dart';

/// Opens (or creates) the conversation with [userId] from anywhere, e.g. the
/// profile "Message" button.
void openConversationWithUser(BuildContext context, String userId) =>
    unawaited(context.push<void>(AppRoutes.chatWithUser(userId)));

/// Resolves the conversation with a user (`POST /conversations`) and replaces
/// itself with the chat; shows "not allowed" when messaging is blocked.
class ChatWithUserScreen extends ConsumerStatefulWidget {
  /// Creates the resolver.
  const ChatWithUserScreen({required this.userId, super.key});

  /// Partner user id.
  final String userId;

  @override
  ConsumerState<ChatWithUserScreen> createState() => _ChatWithUserState();
}

class _ChatWithUserState extends ConsumerState<ChatWithUserScreen> {
  AppFailure? _failure;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _resolve());
  }

  Future<void> _resolve() async {
    setState(() => _failure = null);
    try {
      final conversation = await ref
          .read(chatRepositoryProvider)
          .conversationWithUser(widget.userId);
      if (mounted) context.pushReplacement(AppRoutes.chat(conversation.id));
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _failure = failure);
    }
  }

  @override
  Widget build(BuildContext context) {
    final failure = _failure;
    return Scaffold(
      appBar: AppBar(),
      body: failure == null
          ? const Center(child: CircularProgressIndicator())
          : failure is ForbiddenFailure
          ? EmptyState(
              icon: Icons.block,
              title: context.l10n.chatCannotMessageTitle,
              message: context.l10n.chatCannotMessage,
            )
          : ErrorState(failure: failure, onRetry: _resolve),
    );
  }
}
