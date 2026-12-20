import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:nova_app/shared/models/user_summary.dart';

part 'notification_view.freezed.dart';
part 'notification_view.g.dart';

/// `NotificationType` of the Prisma schema.
@JsonEnum(alwaysCreate: true)
enum NotificationType {
  /// Someone followed me.
  @JsonValue('NEW_FOLLOWER')
  newFollower,

  /// Someone asked to follow my private account.
  @JsonValue('FOLLOW_REQUEST')
  followRequest,

  /// My follow request was accepted.
  @JsonValue('FOLLOW_REQUEST_ACCEPTED')
  followRequestAccepted,

  /// Someone liked my video.
  @JsonValue('VIDEO_LIKE')
  videoLike,

  /// Someone commented on my video.
  @JsonValue('COMMENT')
  comment,

  /// Someone replied to my comment.
  @JsonValue('COMMENT_REPLY')
  commentReply,

  /// Someone liked my comment.
  @JsonValue('COMMENT_LIKE')
  commentLike,

  /// Someone mentioned me.
  @JsonValue('MENTION')
  mention,

  /// A new chat message.
  @JsonValue('MESSAGE')
  message,

  /// Someone liked my project.
  @JsonValue('PROJECT_LIKE')
  projectLike,

  /// A video of mine finished processing and was published.
  @JsonValue('VIDEO_PUBLISHED')
  videoPublished,

  /// A moderation decision.
  @JsonValue('MODERATION')
  moderation,

  /// Verification outcome.
  @JsonValue('VERIFICATION')
  verification,

  /// Announcement from the platform.
  @JsonValue('SYSTEM')
  system,

  /// Unknown type (forward compatibility): rendered as a generic entry.
  unknown,
}

/// An in-app notification (`NotificationView`, contract §2).
@freezed
abstract class NotificationView with _$NotificationView {
  /// Creates a notification.
  const factory NotificationView({
    required String id,
    required DateTime createdAt,
    @JsonKey(unknownEnumValue: NotificationType.unknown)
    @Default(NotificationType.unknown)
    NotificationType type,
    UserSummary? actor,
    String? entityType,
    String? entityId,
    @Default(<String, dynamic>{}) Map<String, dynamic> data,
    @Default(false) bool isRead,
  }) = _NotificationView;

  /// Decodes the API JSON.
  factory NotificationView.fromJson(Map<String, dynamic> json) =>
      _$NotificationViewFromJson(json);
}
