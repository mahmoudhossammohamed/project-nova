import 'package:flutter/foundation.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/shared/models/message_view.dart';

/// Where a message of the local timeline is in its send lifecycle.
enum SendState {
  /// Stored by the server (the normal state of received messages).
  sent,

  /// Uploading media or waiting for the server's acknowledgement.
  sending,

  /// Could not be sent because the device/socket is offline; it is sent
  /// automatically when the connection is back.
  queued,

  /// Failed permanently until the user taps "retry".
  failed,
}

/// A media file chosen on this device, shown while it uploads.
@immutable
class LocalAttachment {
  /// Creates the attachment.
  const LocalAttachment({
    required this.path,
    required this.mimeType,
    required this.isVideo,
    this.fileName,
    this.width,
    this.height,
  });

  /// File on disk.
  final String path;

  /// MIME type sent to `POST /uploads`.
  final String mimeType;

  /// Video (`CHAT_VIDEO`) or image (`CHAT_IMAGE`).
  final bool isVideo;

  /// Original name (display only).
  final String? fileName;

  /// Pixel width when known.
  final int? width;

  /// Pixel height when known.
  final int? height;
}

/// One entry of the chat timeline: a [MessageView] plus local send state.
///
/// Optimistic messages carry `id == 'local:<clientMessageId>'` until the
/// server's copy (same `clientMessageId`) replaces them.
@immutable
class ChatMessage {
  /// Creates an entry.
  const ChatMessage({
    required this.message,
    this.sendState = SendState.sent,
    this.uploadProgress,
    this.failure,
    this.attachment,
    this.uploadId,
  });

  /// A not-yet-confirmed message created on this device.
  factory ChatMessage.pending({
    required MessageView message,
    LocalAttachment? attachment,
  }) => ChatMessage(
    message: message,
    sendState: SendState.sending,
    attachment: attachment,
  );

  /// Prefix of locally generated ids.
  static const localPrefix = 'local:';

  /// The message as the UI renders it.
  final MessageView message;

  /// Send lifecycle.
  final SendState sendState;

  /// Upload progress `0..1` while media is uploading.
  final double? uploadProgress;

  /// Why sending failed.
  final AppFailure? failure;

  /// Local file of a media message that is not confirmed yet.
  final LocalAttachment? attachment;

  /// Completed upload (so a retry does not upload twice).
  final String? uploadId;

  /// Stable list key: the client id while optimistic, else the server id.
  String get key => message.clientMessageId ?? message.id;

  /// True while the server has not confirmed this entry.
  bool get isLocal => message.id.startsWith(localPrefix);

  /// Copy with changes.
  ChatMessage copyWith({
    MessageView? message,
    SendState? sendState,
    double? uploadProgress,
    AppFailure? failure,
    bool clearFailure = false,
    bool clearAttachment = false,
    String? uploadId,
  }) => ChatMessage(
    message: message ?? this.message,
    sendState: sendState ?? this.sendState,
    uploadProgress: uploadProgress ?? this.uploadProgress,
    failure: clearFailure ? null : (failure ?? this.failure),
    attachment: clearAttachment ? null : attachment,
    uploadId: uploadId ?? this.uploadId,
  );
}

/// Deletion scope of `DELETE /messages/:id`.
enum MessageDeleteScope {
  /// Only hide it for me.
  me,

  /// Tombstone it for both sides (sender, within 48 h).
  everyone;

  /// Query value.
  String get wireName => name;
}

/// "Delete for everyone" is allowed for the sender within this window.
const messageDeleteForEveryoneWindow = Duration(hours: 48);

/// Whether the current user may delete [message] for everyone.
bool canDeleteForEveryone(
  MessageView message, {
  required String currentUserId,
  required DateTime now,
}) =>
    message.senderId == currentUserId &&
    !message.isDeleted &&
    !message.id.startsWith(ChatMessage.localPrefix) &&
    now.difference(message.createdAt) <= messageDeleteForEveryoneWindow;
