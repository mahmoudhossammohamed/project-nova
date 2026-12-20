import 'package:flutter/foundation.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/shared/models/conversation_view.dart';
import 'package:nova_app/shared/models/message_view.dart';
import 'package:nova_app/shared/models/notification_view.dart';

/// Wire names of the Socket.IO events (`packages/shared-contracts/src/socket-events.ts`).
abstract final class RealtimeEventNames {
  /// Client → server: send a message (ack).
  static const messageSend = 'message:send';

  /// Client → server: mark a conversation as read (ack).
  static const conversationRead = 'conversation:read';

  /// Client → server: started typing.
  static const typingStart = 'typing:start';

  /// Client → server: stopped typing.
  static const typingStop = 'typing:stop';

  /// Client → server: subscribe to presence updates (ack).
  static const presenceWatch = 'presence:watch';

  /// Server → client: a new message (emitted with an ack ⇒ DELIVERED).
  static const messageNew = 'message:new';

  /// Server → client: DELIVERED/READ receipts.
  static const messageStatus = 'message:status';

  /// Server → client: a message was deleted.
  static const messageDeleted = 'message:deleted';

  /// Server → client: a conversation changed (last message, unread count).
  static const conversationUpdated = 'conversation:updated';

  /// Server → client: the partner started/stopped typing.
  static const typing = 'typing';

  /// Server → client: a watched user went on/offline.
  static const presenceUpdate = 'presence:update';

  /// Server → client: a new notification.
  static const notificationNew = 'notification:new';

  /// Server → client: new unread notification total.
  static const notificationUnreadCount = 'notification:unread-count';

  /// Server → client: new unread message total.
  static const unreadUpdate = 'unread:update';

  /// Every server → client event the app listens to.
  static const serverEvents = [
    messageNew,
    messageStatus,
    messageDeleted,
    conversationUpdated,
    typing,
    presenceUpdate,
    notificationNew,
    notificationUnreadCount,
    unreadUpdate,
  ];
}

/// Payload of `message:send` (`SendMessagePayload` of the shared contracts).
@immutable
class SendMessagePayload {
  /// Creates a payload.
  const SendMessagePayload({
    required this.conversationId,
    required this.clientMessageId,
    required this.type,
    this.body,
    this.uploadId,
    this.sharedVideoId,
    this.sharedProjectId,
    this.sharedUserId,
    this.replyToId,
  });

  /// Target conversation.
  final String conversationId;

  /// Idempotency key, unique per sender.
  final String clientMessageId;

  /// Message kind.
  final MessageType type;

  /// Text (≤ 2000) for `TEXT`.
  final String? body;

  /// Completed upload for `IMAGE`/`VIDEO`.
  final String? uploadId;

  /// Entity of a `SHARED_VIDEO`.
  final String? sharedVideoId;

  /// Entity of a `SHARED_PROJECT`.
  final String? sharedProjectId;

  /// Entity of a `SHARED_PROFILE`.
  final String? sharedUserId;

  /// Quoted message.
  final String? replyToId;

  /// Wire name of [type].
  static String typeName(MessageType type) => switch (type) {
    MessageType.text || MessageType.unknown => 'TEXT',
    MessageType.image => 'IMAGE',
    MessageType.video => 'VIDEO',
    MessageType.sharedVideo => 'SHARED_VIDEO',
    MessageType.sharedProject => 'SHARED_PROJECT',
    MessageType.sharedProfile => 'SHARED_PROFILE',
  };

  /// JSON body for the socket event and the REST fallback (null fields are
  /// omitted; `conversationId` stays in the payload, which the REST path
  /// ignores).
  Map<String, Object?> toJson() => {
    'conversationId': conversationId,
    'clientMessageId': clientMessageId,
    'type': typeName(type),
    if (body != null) 'body': body,
    if (uploadId != null) 'uploadId': uploadId,
    if (sharedVideoId != null) 'sharedVideoId': sharedVideoId,
    if (sharedProjectId != null) 'sharedProjectId': sharedProjectId,
    if (sharedUserId != null) 'sharedUserId': sharedUserId,
    if (replyToId != null) 'replyToId': replyToId,
  };
}

/// A server → client event, decoded.
sealed class RealtimeEvent {
  const RealtimeEvent();
}

/// `message:new`.
final class MessageNewEvent extends RealtimeEvent {
  /// Creates the event.
  const MessageNewEvent(this.message);

  /// The message.
  final MessageView message;
}

/// `message:status`.
final class MessageStatusEvent extends RealtimeEvent {
  /// Creates the event.
  const MessageStatusEvent({
    required this.conversationId,
    required this.messageIds,
    required this.status,
    required this.at,
  });

  /// Conversation of the messages.
  final String conversationId;

  /// Affected messages.
  final List<String> messageIds;

  /// New state (`delivered` or `read`).
  final MessageStatus status;

  /// When the state was reached.
  final DateTime at;
}

/// `message:deleted`.
final class MessageDeletedEvent extends RealtimeEvent {
  /// Creates the event.
  const MessageDeletedEvent({
    required this.conversationId,
    required this.messageId,
    required this.scope,
  });

  /// Conversation of the message.
  final String conversationId;

  /// Deleted message.
  final String messageId;

  /// `me` or `everyone`.
  final String scope;

  /// True when the tombstone should replace the message for everyone.
  bool get forEveryone => scope == 'everyone';
}

/// `conversation:updated`.
final class ConversationUpdatedEvent extends RealtimeEvent {
  /// Creates the event.
  const ConversationUpdatedEvent(this.conversation);

  /// New state of the conversation.
  final ConversationView conversation;
}

/// `typing`.
final class TypingEvent extends RealtimeEvent {
  /// Creates the event.
  const TypingEvent({
    required this.conversationId,
    required this.userId,
    required this.isTyping,
  });

  /// Conversation.
  final String conversationId;

  /// Who is typing.
  final String userId;

  /// Started (`true`) or stopped.
  final bool isTyping;
}

/// `presence:update`.
final class PresenceEvent extends RealtimeEvent {
  /// Creates the event.
  const PresenceEvent({
    required this.userId,
    required this.online,
    this.lastSeenAt,
  });

  /// User.
  final String userId;

  /// Online now.
  final bool online;

  /// Last activity (when known and shared).
  final DateTime? lastSeenAt;
}

/// `notification:new`.
final class NotificationNewEvent extends RealtimeEvent {
  /// Creates the event.
  const NotificationNewEvent(this.notification);

  /// The notification.
  final NotificationView notification;
}

/// `notification:unread-count`.
final class NotificationUnreadCountEvent extends RealtimeEvent {
  /// Creates the event.
  const NotificationUnreadCountEvent(this.count);

  /// Unread notifications.
  final int count;
}

/// `unread:update`.
final class UnreadUpdateEvent extends RealtimeEvent {
  /// Creates the event.
  const UnreadUpdateEvent(this.total);

  /// Total unread messages.
  final int total;
}

/// Decodes a server event; returns `null` for unknown names and malformed
/// payloads (a bad frame must never crash the connection).
RealtimeEvent? decodeRealtimeEvent(String name, Object? data) {
  try {
    final json = data is Map ? asJsonObject(data) : const <String, dynamic>{};
    switch (name) {
      case RealtimeEventNames.messageNew:
        return MessageNewEvent(MessageView.fromJson(json));
      case RealtimeEventNames.messageStatus:
        return MessageStatusEvent(
          conversationId: json['conversationId'] as String,
          messageIds: (json['messageIds'] as List<Object?>).cast<String>(),
          status: json['status'] == 'READ'
              ? MessageStatus.read
              : MessageStatus.delivered,
          at: DateTime.parse(json['at'] as String),
        );
      case RealtimeEventNames.messageDeleted:
        return MessageDeletedEvent(
          conversationId: json['conversationId'] as String,
          messageId: json['messageId'] as String,
          scope: (json['scope'] as String?) ?? 'everyone',
        );
      case RealtimeEventNames.conversationUpdated:
        return ConversationUpdatedEvent(ConversationView.fromJson(json));
      case RealtimeEventNames.typing:
        return TypingEvent(
          conversationId: json['conversationId'] as String,
          userId: json['userId'] as String,
          isTyping: json['isTyping'] as bool? ?? false,
        );
      case RealtimeEventNames.presenceUpdate:
        final seen = json['lastSeenAt'] as String?;
        return PresenceEvent(
          userId: json['userId'] as String,
          online: json['online'] as bool? ?? false,
          lastSeenAt: seen == null ? null : DateTime.tryParse(seen),
        );
      case RealtimeEventNames.notificationNew:
        return NotificationNewEvent(NotificationView.fromJson(json));
      case RealtimeEventNames.notificationUnreadCount:
        return NotificationUnreadCountEvent((json['count'] as num).toInt());
      case RealtimeEventNames.unreadUpdate:
        return UnreadUpdateEvent((json['total'] as num).toInt());
    }
  } on Object {
    return null;
  }
  return null;
}
