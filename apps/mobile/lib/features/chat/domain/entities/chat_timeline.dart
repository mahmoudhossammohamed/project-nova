import 'package:nova_app/features/chat/domain/entities/chat_message.dart';
import 'package:nova_app/shared/models/message_view.dart';

/// Newest first; ties broken by id so the order is deterministic.
int compareNewestFirst(ChatMessage a, ChatMessage b) {
  final byTime = b.message.createdAt.compareTo(a.message.createdAt);
  return byTime != 0 ? byTime : b.message.id.compareTo(a.message.id);
}

/// Merges [incoming] server messages into [existing] (both newest-first
/// timelines of one conversation).
///
/// * De-duplicates by server id **and** by `clientMessageId`: the server's
///   copy replaces the optimistic one that carries the same client id (the
///   ack, a `message:new` echo and a history page can all deliver it).
/// * Never downgrades a status (`READ` stays `READ`), and keeps a tombstone.
/// * The result is sorted newest-first.
List<ChatMessage> mergeMessages(
  List<ChatMessage> existing,
  Iterable<MessageView> incoming,
) {
  final byKey = <String, ChatMessage>{};
  final localByClientId = <String, String>{};
  for (final entry in existing) {
    byKey[entry.message.id] = entry;
    final clientId = entry.message.clientMessageId;
    if (clientId != null) localByClientId[clientId] = entry.message.id;
  }

  for (final server in incoming) {
    final clientId = server.clientMessageId;
    final matchedId = server.id.startsWith(ChatMessage.localPrefix)
        ? null
        : (byKey.containsKey(server.id)
              ? server.id
              : (clientId == null ? null : localByClientId[clientId]));
    final previous = matchedId == null ? null : byKey[matchedId];
    if (previous == null) {
      byKey[server.id] = ChatMessage(message: server);
      if (clientId != null) localByClientId[clientId] = server.id;
      continue;
    }
    if (matchedId != server.id) byKey.remove(matchedId);
    final old = previous.message;
    final status = old.status.isAtLeast(server.status)
        ? old.status
        : server.status;
    byKey[server.id] = ChatMessage(
      message: server.copyWith(
        status: status,
        isDeleted: server.isDeleted || old.isDeleted,
        readAt: server.readAt ?? old.readAt,
        deliveredAt: server.deliveredAt ?? old.deliveredAt,
      ),
    );
    if (clientId != null) localByClientId[clientId] = server.id;
  }
  return byKey.values.toList()..sort(compareNewestFirst);
}

/// Raises the status of [messageIds] to [status] (never lowers it).
List<ChatMessage> applyStatus(
  List<ChatMessage> messages,
  Set<String> messageIds,
  MessageStatus status,
  DateTime at,
) => [
  for (final entry in messages)
    if (messageIds.contains(entry.message.id) &&
        !entry.message.status.isAtLeast(status))
      entry.copyWith(
        message: entry.message.copyWith(
          status: status,
          deliveredAt: entry.message.deliveredAt ?? at,
          readAt: status == MessageStatus.read ? at : entry.message.readAt,
        ),
      )
    else
      entry,
];

/// Marks every message of mine up to (and including) the newest one that is
/// `READ`-confirmed; used when the partner's read receipt covers a range.
List<ChatMessage> markOwnMessagesRead(
  List<ChatMessage> messages,
  String currentUserId,
  DateTime at,
) => [
  for (final entry in messages)
    if (entry.message.senderId == currentUserId &&
        !entry.isLocal &&
        !entry.message.status.isAtLeast(MessageStatus.read))
      entry.copyWith(
        message: entry.message.copyWith(status: MessageStatus.read, readAt: at),
      )
    else
      entry,
];

/// Turns a message into its "deleted for everyone" tombstone.
ChatMessage tombstone(ChatMessage entry) => entry.copyWith(
  message: entry.message.copyWith(
    isDeleted: true,
    body: null,
    media: null,
    sharedVideo: null,
    sharedProject: null,
    sharedUser: null,
  ),
  clearAttachment: true,
);

/// One row of the rendered timeline.
sealed class TimelineItem {
  const TimelineItem();
}

/// A message bubble.
final class TimelineMessage extends TimelineItem {
  /// Creates the row.
  const TimelineMessage(this.entry, {required this.startsGroup});

  /// The message.
  final ChatMessage entry;

  /// True when the previous (older) message is from someone else, so extra
  /// spacing separates the groups.
  final bool startsGroup;
}

/// A day separator ("Today", "Yesterday", a date).
final class TimelineDay extends TimelineItem {
  /// Creates the row.
  const TimelineDay(this.day);

  /// Local midnight of the day.
  final DateTime day;
}

/// Builds the rows of a **reversed** list from a newest-first [messages]:
/// index 0 is the newest message and a [TimelineDay] row follows (visually
/// above) the oldest message of each local calendar day.
List<TimelineItem> buildTimeline(List<ChatMessage> messages) {
  final items = <TimelineItem>[];
  for (var i = 0; i < messages.length; i++) {
    final entry = messages[i];
    final older = i + 1 < messages.length ? messages[i + 1] : null;
    items.add(
      TimelineMessage(
        entry,
        startsGroup:
            older == null || older.message.senderId != entry.message.senderId,
      ),
    );
    final day = _dayOf(entry.message.createdAt);
    if (older == null || _dayOf(older.message.createdAt) != day) {
      items.add(TimelineDay(day));
    }
  }
  return items;
}

DateTime _dayOf(DateTime time) {
  final local = time.toLocal();
  return DateTime(local.year, local.month, local.day);
}
