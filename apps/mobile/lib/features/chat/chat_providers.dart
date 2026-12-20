import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/realtime/realtime_client.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/realtime/realtime_providers.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/chat/data/chat_repository_impl.dart';
import 'package:nova_app/features/chat/domain/repositories/chat_repository.dart';
import 'package:nova_app/shared/models/conversation_view.dart';
import 'package:nova_app/shared/models/message_view.dart';

/// Messaging REST repository.
final chatRepositoryProvider = Provider<ChatRepository>(
  (ref) => ChatRepositoryImpl(ref.watch(apiClientProvider)),
);

/// Sends a message over the socket when connected (ack ⇒ stored message),
/// otherwise – or after an ack timeout – over REST. `clientMessageId` makes
/// the retry idempotent on the server.
class MessageSender {
  /// Creates the sender.
  MessageSender({required this.realtime, required this.repository});

  /// Realtime connection.
  final RealtimeClient realtime;

  /// REST fallback.
  final ChatRepository repository;

  /// Sends [payload]; throws an [AppFailure]. Returns the stored message, or
  /// `null` when the socket ack did not carry it.
  Future<MessageView?> send(SendMessagePayload payload) async {
    if (realtime.state.isConnected) {
      try {
        final json = await realtime.sendMessage(payload);
        return json == null ? null : MessageView.fromJson(json);
      } on RealtimeNotConnectedException {
        // Fall through to REST.
      } on RealtimeAckException catch (error) {
        if (error.code != 'ACK_TIMEOUT') throw error.toFailure();
      }
    }
    return repository.sendMessage(payload);
  }
}

/// The message sender.
final messageSenderProvider = Provider<MessageSender>(
  (ref) => MessageSender(
    realtime: ref.watch(realtimeClientProvider),
    repository: ref.watch(chatRepositoryProvider),
  ),
);

/// Conversations in which the partner is typing right now. Entries expire
/// after 6 s without a refresh (the server auto-expires the same way).
class TypingTracker extends Notifier<Set<String>> {
  /// How long a `typing:true` stays valid.
  static const ttl = Duration(seconds: 6);

  final Map<String, Timer> _timers = {};

  @override
  Set<String> build() {
    final me = ref.watch(currentUserProvider.select((user) => user?.id));
    final sub = ref.watch(realtimeEventsProvider).listen((event) {
      if (event is! TypingEvent || event.userId == me) return;
      _set(event.conversationId, typing: event.isTyping);
    });
    ref.onDispose(() {
      unawaited(sub.cancel());
      for (final timer in _timers.values) {
        timer.cancel();
      }
      _timers.clear();
    });
    return const {};
  }

  void _set(String conversationId, {required bool typing}) {
    _timers.remove(conversationId)?.cancel();
    if (typing) {
      _timers[conversationId] = Timer(ttl, () {
        _timers.remove(conversationId);
        state = {...state}..remove(conversationId);
      });
      state = {...state, conversationId};
    } else {
      state = {...state}..remove(conversationId);
    }
  }
}

/// Conversation ids whose partner is typing.
final typingConversationsProvider =
    NotifierProvider<TypingTracker, Set<String>>(TypingTracker.new);

/// Live presence of one user.
class PresenceInfo {
  /// Creates the info.
  const PresenceInfo({required this.online, this.lastSeenAt});

  /// Online now.
  final bool online;

  /// Last activity.
  final DateTime? lastSeenAt;
}

/// Presence overrides received over the socket, by user id (the
/// conversation payload carries the initial value).
class PresenceTracker extends Notifier<Map<String, PresenceInfo>> {
  @override
  Map<String, PresenceInfo> build() {
    final sub = ref.watch(realtimeEventsProvider).listen((event) {
      if (event is PresenceEvent) {
        state = {
          ...state,
          event.userId: PresenceInfo(
            online: event.online,
            lastSeenAt: event.lastSeenAt,
          ),
        };
      }
    });
    ref.onDispose(() => unawaited(sub.cancel()));
    return const {};
  }
}

/// Presence by user id.
final presenceProvider =
    NotifierProvider<PresenceTracker, Map<String, PresenceInfo>>(
      PresenceTracker.new,
    );

/// One conversation (header data), `GET /conversations/:id`.
final conversationDetailProvider =
    FutureProvider.family<ConversationView, String>(
      (ref, id) => ref.watch(chatRepositoryProvider).conversation(id),
    );
