import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/features/chat/domain/entities/chat_message.dart';
import 'package:nova_app/features/chat/domain/repositories/chat_repository.dart';
import 'package:nova_app/shared/models/conversation_view.dart';
import 'package:nova_app/shared/models/message_view.dart';

/// [ChatRepository] over the REST API.
class ChatRepositoryImpl implements ChatRepository {
  /// Creates the repository.
  ChatRepositoryImpl(this._api);

  final ApiClient _api;

  @override
  Future<CursorPage<ConversationView>> conversations({
    String? query,
    String? cursor,
  }) async => CursorPage.fromJson(
    await _api.get(
      '/conversations',
      query: {
        'q': (query == null || query.trim().isEmpty) ? null : query.trim(),
        'cursor': cursor,
        'limit': 30,
      },
    ),
    ConversationView.fromJson,
  );

  @override
  Future<ConversationView> conversationWithUser(String userId) async =>
      parseJson(
        await _api.post('/conversations', data: {'userId': userId}),
        ConversationView.fromJson,
      );

  @override
  Future<ConversationView> conversation(String id) async => parseJson(
    await _api.get('/conversations/${Uri.encodeComponent(id)}'),
    ConversationView.fromJson,
  );

  @override
  Future<void> deleteConversation(String id) async {
    await _api.delete('/conversations/${Uri.encodeComponent(id)}');
  }

  @override
  Future<int> unreadMessageCount() async => parseJson(
    await _api.get('/conversations/unread-count'),
    (json) => (json['count'] as num?)?.toInt() ?? 0,
  );

  @override
  Future<CursorPage<MessageView>> messages(
    String conversationId, {
    String? cursor,
    int limit = 30,
  }) async => CursorPage.fromJson(
    await _api.get(
      '/conversations/${Uri.encodeComponent(conversationId)}/messages',
      query: {'cursor': cursor, 'limit': limit},
    ),
    MessageView.fromJson,
  );

  @override
  Future<MessageView> sendMessage(SendMessagePayload payload) async {
    final body = payload.toJson()..remove('conversationId');
    return parseJson(
      await _api.post(
        '/conversations/${Uri.encodeComponent(payload.conversationId)}/messages',
        data: body,
      ),
      MessageView.fromJson,
    );
  }

  @override
  Future<void> markRead(String conversationId, {String? upToMessageId}) async {
    await _api.post(
      '/conversations/${Uri.encodeComponent(conversationId)}/read',
      data: {'upToMessageId': ?upToMessageId},
    );
  }

  @override
  Future<void> deleteMessage(String messageId, MessageDeleteScope scope) async {
    await _api.delete(
      '/messages/${Uri.encodeComponent(messageId)}?scope=${scope.wireName}',
    );
  }
}
