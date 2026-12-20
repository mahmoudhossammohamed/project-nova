import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/models/video_view.dart';

part 'message_view.freezed.dart';
part 'message_view.g.dart';

/// `MessageType` of the Prisma schema.
@JsonEnum(alwaysCreate: true)
enum MessageType {
  /// Plain text (≤ 2000 characters).
  @JsonValue('TEXT')
  text,

  /// Private image.
  @JsonValue('IMAGE')
  image,

  /// Private video.
  @JsonValue('VIDEO')
  video,

  /// A shared video card.
  @JsonValue('SHARED_VIDEO')
  sharedVideo,

  /// A shared project card.
  @JsonValue('SHARED_PROJECT')
  sharedProject,

  /// A shared profile card.
  @JsonValue('SHARED_PROFILE')
  sharedProfile,

  /// A type this client version does not know (forward compatibility).
  unknown,
}

/// Delivery state of a message that exists on the server.
@JsonEnum(alwaysCreate: true)
enum MessageStatus {
  /// Stored by the server.
  @JsonValue('SENT')
  sent,

  /// Received by the recipient's device.
  @JsonValue('DELIVERED')
  delivered,

  /// Seen by the recipient.
  @JsonValue('READ')
  read;

  /// True when this state is at least as advanced as [other].
  bool isAtLeast(MessageStatus other) => index >= other.index;
}

/// Media attached to an `IMAGE`/`VIDEO` message (private signed URLs).
@freezed
abstract class MessageMedia with _$MessageMedia {
  /// Creates the media descriptor.
  const factory MessageMedia({
    required String url,
    String? thumbnailUrl,
    @Default('') String mimeType,
    int? width,
    int? height,
    int? durationMs,
  }) = _MessageMedia;

  /// Decodes the API JSON.
  factory MessageMedia.fromJson(Map<String, dynamic> json) =>
      _$MessageMediaFromJson(json);
}

/// The quoted message of a reply.
@freezed
abstract class MessageReplyPreview with _$MessageReplyPreview {
  /// Creates the preview.
  const factory MessageReplyPreview({
    required String id,
    required String senderId,
    @JsonKey(unknownEnumValue: MessageType.unknown)
    @Default(MessageType.text)
    MessageType type,
    @Default('') String bodyPreview,
  }) = _MessageReplyPreview;

  /// Decodes the API JSON.
  factory MessageReplyPreview.fromJson(Map<String, dynamic> json) =>
      _$MessageReplyPreviewFromJson(json);
}

/// Minimal project card data of a `SHARED_PROJECT` message (subset of the
/// contract's `ProjectView`; parsed leniently so an unexpected shape shows
/// the "unavailable" placeholder instead of failing the whole page).
@freezed
abstract class SharedProjectPreview with _$SharedProjectPreview {
  /// Creates the preview.
  const factory SharedProjectPreview({
    required String id,
    required String name,
    String? description,
    String? coverUrl,
    String? ownerName,
  }) = _SharedProjectPreview;

  /// Reads a `ProjectView` JSON object.
  factory SharedProjectPreview.fromProjectJson(Map<String, dynamic> json) {
    final images = json['images'];
    String? cover;
    if (images is List && images.isNotEmpty && images.first is Map) {
      cover = (images.first as Map)['url'] as String?;
    }
    final owner = json['owner'];
    return SharedProjectPreview(
      id: json['id'] as String,
      name: (json['name'] as String?) ?? '',
      description: json['description'] as String?,
      coverUrl: cover,
      ownerName: owner is Map ? owner['displayName'] as String? : null,
    );
  }
}

VideoView? _lenientVideo(Object? json) {
  if (json is! Map) return null;
  try {
    return VideoView.fromJson(Map<String, dynamic>.from(json));
  } on Object {
    return null;
  }
}

SharedProjectPreview? _lenientProject(Object? json) {
  if (json is! Map) return null;
  try {
    return SharedProjectPreview.fromProjectJson(
      Map<String, dynamic>.from(json),
    );
  } on Object {
    return null;
  }
}

/// A chat message (`MessageView`, contract §2).
@freezed
abstract class MessageView with _$MessageView {
  /// Creates a message.
  const factory MessageView({
    required String id,
    required String conversationId,
    required String senderId,
    required DateTime createdAt,
    String? clientMessageId,
    @JsonKey(unknownEnumValue: MessageType.unknown)
    @Default(MessageType.text)
    MessageType type,
    String? body,
    MessageMedia? media,
    @JsonKey(fromJson: _lenientVideo, includeToJson: false)
    VideoView? sharedVideo,
    @JsonKey(fromJson: _lenientProject, includeToJson: false)
    SharedProjectPreview? sharedProject,
    UserSummary? sharedUser,
    MessageReplyPreview? replyTo,
    @JsonKey(unknownEnumValue: MessageStatus.sent)
    @Default(MessageStatus.sent)
    MessageStatus status,
    DateTime? deliveredAt,
    DateTime? readAt,
    @Default(false) bool isDeleted,
  }) = _MessageView;

  /// Decodes the API JSON.
  factory MessageView.fromJson(Map<String, dynamic> json) =>
      _$MessageViewFromJson(json);
}
