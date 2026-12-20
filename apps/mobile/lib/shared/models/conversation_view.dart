import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:nova_app/shared/models/message_view.dart';

part 'conversation_view.freezed.dart';
part 'conversation_view.g.dart';

/// The other person of a conversation: a `UserSummary` plus presence.
@freezed
abstract class ConversationParticipant with _$ConversationParticipant {
  /// Creates a participant.
  const factory ConversationParticipant({
    required String id,
    required String username,
    required String displayName,
    String? avatarUrl,
    @Default(false) bool isVerified,
    @Default(false) bool isPrivate,
    @Default(false) bool isOnline,
    DateTime? lastSeenAt,
  }) = _ConversationParticipant;

  /// Decodes the API JSON.
  factory ConversationParticipant.fromJson(Map<String, dynamic> json) =>
      _$ConversationParticipantFromJson(json);
}

/// One row of the inbox (`ConversationView`, contract §2).
@freezed
abstract class ConversationView with _$ConversationView {
  /// Creates a conversation.
  const factory ConversationView({
    required String id,
    required ConversationParticipant participant,
    required DateTime updatedAt,
    MessageView? lastMessage,
    @Default(0) int unreadCount,
  }) = _ConversationView;

  /// Decodes the API JSON.
  factory ConversationView.fromJson(Map<String, dynamic> json) =>
      _$ConversationViewFromJson(json);
}
