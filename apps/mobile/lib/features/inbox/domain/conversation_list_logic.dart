import 'package:nova_app/shared/models/conversation_view.dart';

/// Inserts or replaces [conversation] and keeps the list ordered by
/// `updatedAt`, newest first.
List<ConversationView> upsertConversation(
  List<ConversationView> list,
  ConversationView conversation,
) {
  final result = [
    for (final c in list)
      if (c.id != conversation.id) c,
    conversation,
  ]..sort((a, b) => b.updatedAt.compareTo(a.updatedAt));
  return result;
}

/// Sum of unread messages over [list].
int totalUnread(Iterable<ConversationView> list) =>
    list.fold(0, (sum, c) => sum + c.unreadCount);

/// Plain-text preview of a conversation's last message is built in the
/// presentation layer (it needs localisation); this decides whether the row
/// shows a "typing…" preview instead.
bool showsTyping(Set<String> typingConversations, String conversationId) =>
    typingConversations.contains(conversationId);
