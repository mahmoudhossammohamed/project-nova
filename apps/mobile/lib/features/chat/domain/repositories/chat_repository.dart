import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/features/chat/domain/entities/chat_message.dart';
import 'package:nova_app/shared/models/conversation_view.dart';
import 'package:nova_app/shared/models/message_view.dart';

/// Messaging REST API (`docs/api/API_CONTRACT.md` §3.7). Throws `AppFailure`.
abstract interface class ChatRepository {
  /// `GET /conversations`; [query] searches names and message text.
  Future<CursorPage<ConversationView>> conversations({
    String? query,
    String? cursor,
  });

  /// `POST /conversations` – get-or-create the conversation with [userId]
  /// (`403 MESSAGING_NOT_ALLOWED` when blocked / not allowed).
  Future<ConversationView> conversationWithUser(String userId);

  /// `GET /conversations/:id`.
  Future<ConversationView> conversation(String id);

  /// `DELETE /conversations/:id` – hides it and clears my history.
  Future<void> deleteConversation(String id);

  /// `GET /conversations/unread-count`.
  Future<int> unreadMessageCount();

  /// `GET /conversations/:id/messages` – newest first.
  Future<CursorPage<MessageView>> messages(
    String conversationId, {
    String? cursor,
    int limit,
  });

  /// `POST /conversations/:id/messages` – REST fallback of `message:send`.
  Future<MessageView> sendMessage(SendMessagePayload payload);

  /// `POST /conversations/:id/read`.
  Future<void> markRead(String conversationId, {String? upToMessageId});

  /// `DELETE /messages/:id?scope=`.
  Future<void> deleteMessage(String messageId, MessageDeleteScope scope);
}
