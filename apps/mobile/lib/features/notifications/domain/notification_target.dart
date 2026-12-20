import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/shared/models/notification_view.dart';

/// Visual/semantic family of a notification (`docs/api/API_CONTRACT.md` §3.8
/// preference groups).
enum NotificationGroup {
  /// Likes.
  likes,

  /// Comments and replies.
  comments,

  /// Followers and follow requests.
  followers,

  /// Mentions.
  mentions,

  /// Chat messages.
  messages,

  /// Projects.
  projects,

  /// System, moderation, verification, published videos.
  system,
}

/// The group a [type] belongs to.
NotificationGroup groupOf(NotificationType type) => switch (type) {
  NotificationType.videoLike ||
  NotificationType.commentLike => NotificationGroup.likes,
  NotificationType.comment ||
  NotificationType.commentReply => NotificationGroup.comments,
  NotificationType.newFollower ||
  NotificationType.followRequest ||
  NotificationType.followRequestAccepted => NotificationGroup.followers,
  NotificationType.mention => NotificationGroup.mentions,
  NotificationType.message => NotificationGroup.messages,
  NotificationType.projectLike => NotificationGroup.projects,
  NotificationType.videoPublished ||
  NotificationType.moderation ||
  NotificationType.verification ||
  NotificationType.system ||
  NotificationType.unknown => NotificationGroup.system,
};

String? _string(Object? value) =>
    value is String && value.isNotEmpty ? value : null;

/// The app route a notification opens, or `null` when it has no target.
///
/// The contract leaves `entityType` / `data` keys open, so this reads them
/// case-insensitively (`entityType` VIDEO | COMMENT | USER | PROJECT |
/// CONVERSATION; `data.videoId`, `data.conversationId`, `data.username`,
/// `data.projectId`) and falls back to the notification type.
String? notificationLocation(NotificationView n) {
  final entityType = n.entityType?.toLowerCase();
  final entityId = _string(n.entityId);
  final videoId = _string(n.data['videoId']);
  final projectId = _string(n.data['projectId']);
  final conversationId = _string(n.data['conversationId']);
  final username = _string(n.data['username']) ?? n.actor?.username;

  String? video(String? id) => id == null ? null : AppRoutes.video(id);

  switch (entityType) {
    case 'video':
      return video(entityId);
    case 'comment':
      return video(videoId ?? _string(n.data['videoId']));
    case 'project':
      final id = entityId ?? projectId;
      return id == null ? null : AppRoutes.project(id);
    case 'conversation':
      final id = entityId ?? conversationId;
      return id == null ? null : AppRoutes.chat(id);
    case 'user':
      return username == null ? null : AppRoutes.user(username);
  }

  switch (groupOf(n.type)) {
    case NotificationGroup.followers:
      return username == null ? null : AppRoutes.user(username);
    case NotificationGroup.likes ||
        NotificationGroup.comments ||
        NotificationGroup.mentions:
      return video(videoId ?? entityId);
    case NotificationGroup.messages:
      final id = conversationId ?? entityId;
      return id == null ? null : AppRoutes.chat(id);
    case NotificationGroup.projects:
      final id = projectId ?? entityId;
      return id == null ? null : AppRoutes.project(id);
    case NotificationGroup.system:
      return n.type == NotificationType.videoPublished
          ? video(videoId ?? entityId)
          : null;
  }
}
