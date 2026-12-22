import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/connectivity/connectivity_service.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/media/file_upload_service.dart';
import 'package:nova_app/core/media/local_media_picker.dart';
import 'package:nova_app/core/realtime/realtime_client.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/realtime/realtime_providers.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/chat/chat_providers.dart';
import 'package:nova_app/features/chat/domain/entities/chat_message.dart';
import 'package:nova_app/features/chat/domain/entities/chat_timeline.dart';
import 'package:nova_app/features/chat/domain/repositories/chat_repository.dart';
import 'package:nova_app/features/inbox/inbox_providers.dart';
import 'package:nova_app/shared/models/message_view.dart';

/// Generates client message ids (override in tests for determinism).
final clientMessageIdGeneratorProvider = Provider<String Function()>(
  (ref) => generateClientMessageId,
);

/// Wall clock (override in tests).
final chatClockProvider = Provider<DateTime Function()>((ref) => DateTime.now);

/// A random RFC 4122 version-4 UUID (unique per sender, as the contract
/// requires for `clientMessageId`).
String generateClientMessageId([Random? random]) {
  final rng = random ?? Random.secure();
  final bytes = List<int>.generate(16, (_) => rng.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  String hex(int from, int to) => bytes
      .sublist(from, to)
      .map((b) => b.toRadixString(16).padLeft(2, '0'))
      .join();
  return '${hex(0, 4)}-${hex(4, 6)}-${hex(6, 8)}-${hex(8, 10)}-${hex(10, 16)}';
}

/// Snapshot of one conversation's timeline.
@immutable
class ChatState {
  /// Creates a state.
  const ChatState({
    this.messages = const [],
    this.nextCursor,
    this.isLoadingFirst = false,
    this.isLoadingMore = false,
    this.hasLoaded = false,
    this.hasReachedEnd = false,
    this.error,
    this.replyTo,
    this.sendBlocked,
  });

  /// Timeline, newest first (includes optimistic messages).
  final List<ChatMessage> messages;

  /// Cursor of the next (older) page.
  final String? nextCursor;

  /// First page in flight.
  final bool isLoadingFirst;

  /// Older page in flight.
  final bool isLoadingMore;

  /// First page arrived.
  final bool hasLoaded;

  /// No older messages exist.
  final bool hasReachedEnd;

  /// Last history-loading failure.
  final AppFailure? error;

  /// Message being replied to.
  final MessageView? replyTo;

  /// Set when the server refused sending (blocked / not allowed).
  final AppFailure? sendBlocked;

  /// Another older page can be requested.
  bool get canLoadMore =>
      hasLoaded && !hasReachedEnd && nextCursor != null && !isLoadingMore;

  /// Copy with changes.
  ChatState copyWith({
    List<ChatMessage>? messages,
    String? nextCursor,
    bool clearCursor = false,
    bool? isLoadingFirst,
    bool? isLoadingMore,
    bool? hasLoaded,
    bool? hasReachedEnd,
    AppFailure? error,
    bool clearError = false,
    MessageView? replyTo,
    bool clearReply = false,
    AppFailure? sendBlocked,
  }) => ChatState(
    messages: messages ?? this.messages,
    nextCursor: clearCursor ? null : (nextCursor ?? this.nextCursor),
    isLoadingFirst: isLoadingFirst ?? this.isLoadingFirst,
    isLoadingMore: isLoadingMore ?? this.isLoadingMore,
    hasLoaded: hasLoaded ?? this.hasLoaded,
    hasReachedEnd: hasReachedEnd ?? this.hasReachedEnd,
    error: clearError ? null : (error ?? this.error),
    replyTo: clearReply ? null : (replyTo ?? this.replyTo),
    sendBlocked: sendBlocked ?? this.sendBlocked,
  );
}

/// Timeline of one conversation: history paging, optimistic sending with
/// retry/offline queue, receipts, deletion, typing and read marking.
///
/// Kept alive per conversation for the life of the app so queued messages
/// are still sent while another screen is open. (The queue is in memory:
/// messages still queued when the process is killed are lost.)
class ChatController extends Notifier<ChatState> {
  ChatController(this.arg);
  final String arg;

  final Set<String> _inFlight = {};
  Timer? _typingStop;
  Timer? _typingKeepAlive;
  bool _typingSent = false;
  bool _typingRefreshDue = false;
  String? _lastReadId;

  /// Idle time after which "stopped typing" is sent.
  static const typingIdle = Duration(seconds: 3);

  /// Minimum spacing of repeated "typing" signals while the user keeps typing.
  static const typingRefresh = Duration(seconds: 4);

  String get _conversationId => arg;
  String? get _me => ref.read(currentUserProvider)?.id;

  @override
  ChatState build() {
    final realtime = ref.watch(realtimeClientProvider);
    final sub = realtime.events.listen(_onEvent);
    ref
      ..listen<AsyncValue<RealtimeConnectionState>>(
        realtimeConnectionProvider,
        (previous, next) {
          final was = previous?.value?.isConnected ?? false;
          if (!was && (next.value?.isConnected ?? false)) {
            unawaited(_onReconnected());
          }
        },
      )
      ..listen<AsyncValue<bool>>(isOnlineProvider, (previous, next) {
        final was = previous?.value ?? true;
        if (!was && (next.value ?? false)) unawaited(flushQueued());
      })
      ..onDispose(() {
        unawaited(sub.cancel());
        _typingStop?.cancel();
        _typingKeepAlive?.cancel();
        if (_typingSent) {
          realtime.setTyping(arg, typing: false);
        }
      });
    unawaited(Future<void>.microtask(loadFirst));
    return const ChatState();
  }

  ChatRepository get _repo => ref.read(chatRepositoryProvider);

  void _set(ChatState Function(ChatState s) update) {
    if (!ref.mounted) return;
    state = update(state);
  }

  // ---------------------------------------------------------------- history

  /// Loads the newest page (replaces an empty/errored state).
  Future<void> loadFirst() async {
    if (!ref.mounted || state.isLoadingFirst) return;
    _set((s) => s.copyWith(isLoadingFirst: true, clearError: true));
    try {
      final page = await _repo.messages(_conversationId);
      if (!ref.mounted) return;
      _set(
        (s) => s.copyWith(
          messages: mergeMessages(s.messages, page.items),
          nextCursor: page.nextCursor,
          clearCursor: page.nextCursor == null,
          hasLoaded: true,
          hasReachedEnd: page.nextCursor == null,
          isLoadingFirst: false,
        ),
      );
      unawaited(markRead());
      unawaited(flushQueued());
    } on AppFailure catch (failure) {
      _set((s) => s.copyWith(isLoadingFirst: false, error: failure));
    }
  }

  /// Loads the next older page.
  Future<void> loadMore() async {
    final cursor = state.nextCursor;
    if (!state.canLoadMore || cursor == null) return;
    _set((s) => s.copyWith(isLoadingMore: true));
    try {
      final page = await _repo.messages(_conversationId, cursor: cursor);
      _set(
        (s) => s.copyWith(
          messages: mergeMessages(s.messages, page.items),
          nextCursor: page.nextCursor,
          clearCursor: page.nextCursor == null,
          hasReachedEnd: page.nextCursor == null,
          isLoadingMore: false,
        ),
      );
    } on AppFailure catch (failure) {
      _set((s) => s.copyWith(isLoadingMore: false, error: failure));
    }
  }

  /// Fills the gap after a reconnect: merges the newest page.
  Future<void> refreshLatest() async {
    if (!state.hasLoaded) return loadFirst();
    try {
      final page = await _repo.messages(_conversationId);
      _set((s) => s.copyWith(messages: mergeMessages(s.messages, page.items)));
    } on AppFailure {
      // Best effort; realtime keeps the timeline current.
    }
  }

  Future<void> _onReconnected() async {
    await refreshLatest();
    if (!ref.mounted) return;
    await flushQueued();
    if (!ref.mounted) return;
    unawaited(markRead());
  }

  // ---------------------------------------------------------------- realtime

  void _onEvent(RealtimeEvent event) {
    switch (event) {
      case MessageNewEvent(:final message)
          when message.conversationId == _conversationId:
        _set((s) => s.copyWith(messages: mergeMessages(s.messages, [message])));
        if (message.senderId != _me) unawaited(markRead());
      case MessageStatusEvent() when event.conversationId == _conversationId:
        _set(
          (s) => s.copyWith(
            messages: applyStatus(
              s.messages,
              event.messageIds.toSet(),
              event.status,
              event.at,
            ),
          ),
        );
      case MessageDeletedEvent() when event.conversationId == _conversationId:
        _set(
          (s) => s.copyWith(
            messages: [
              for (final m in s.messages)
                if (m.message.id != event.messageId)
                  m
                else if (event.forEveryone)
                  tombstone(m),
            ],
          ),
        );
      default:
        break;
    }
  }

  // ---------------------------------------------------------------- sending

  MessageView _optimistic({
    required String clientId,
    required MessageType type,
    String? body,
  }) {
    final reply = state.replyTo;
    return MessageView(
      id: '${ChatMessage.localPrefix}$clientId',
      conversationId: _conversationId,
      senderId: _me ?? '',
      createdAt: ref.read(chatClockProvider)(),
      clientMessageId: clientId,
      type: type,
      body: body,
      replyTo: reply == null
          ? null
          : MessageReplyPreview(
              id: reply.id,
              senderId: reply.senderId,
              type: reply.type,
              bodyPreview: reply.body ?? '',
            ),
    );
  }

  void _append(ChatMessage entry) {
    _set(
      (s) => s.copyWith(
        messages: [entry, ...s.messages]..sort(compareNewestFirst),
        clearReply: true,
      ),
    );
  }

  /// Sends a text message (no-op for blank text).
  Future<void> sendText(String text) async {
    final body = text.trim();
    if (body.isEmpty) return;
    final clientId = ref.read(clientMessageIdGeneratorProvider)();
    _append(
      ChatMessage.pending(
        message: _optimistic(
          clientId: clientId,
          type: MessageType.text,
          body: body,
        ),
      ),
    );
    stopTyping();
    await _deliver(clientId);
  }

  /// Uploads and sends a photo or video.
  Future<void> sendMedia(PickedLocalMedia media) async {
    final clientId = ref.read(clientMessageIdGeneratorProvider)();
    _append(
      ChatMessage.pending(
        message: _optimistic(
          clientId: clientId,
          type: media.isVideo ? MessageType.video : MessageType.image,
        ),
        attachment: LocalAttachment(
          path: media.path,
          mimeType: media.mimeType,
          isVideo: media.isVideo,
          fileName: media.fileName,
        ),
      ),
    );
    await _deliver(clientId);
  }

  /// Retries a failed or queued message with the same `clientMessageId`.
  Future<void> retry(String key) => _deliver(key);

  /// Removes a message that never reached the server.
  void discard(String key) => _set(
    (s) => s.copyWith(
      messages: [
        for (final m in s.messages)
          if (!(m.key == key && m.isLocal)) m,
      ],
    ),
  );

  /// Sends everything that is queued or failed offline.
  Future<void> flushQueued() async {
    final keys = [
      for (final m in state.messages.reversed)
        if (m.isLocal && m.sendState == SendState.queued) m.key,
    ];
    for (final key in keys) {
      await _deliver(key);
      if (!ref.mounted) return;
    }
  }

  void _update(String key, ChatMessage Function(ChatMessage m) change) => _set(
    (s) => s.copyWith(
      messages: [for (final m in s.messages) m.key == key ? change(m) : m],
    ),
  );

  ChatMessage? _find(String key) {
    for (final m in state.messages) {
      if (m.key == key) return m;
    }
    return null;
  }

  Future<void> _deliver(String key) async {
    final entry = _find(key);
    if (entry == null || !entry.isLocal || !_inFlight.add(key)) return;
    try {
      _update(
        key,
        (m) => m.copyWith(sendState: SendState.sending, clearFailure: true),
      );
      var uploadId = entry.uploadId;
      final attachment = entry.attachment;
      if (attachment != null && uploadId == null) {
        uploadId = await ref
            .read(fileUploadServiceProvider)
            .upload(
              path: attachment.path,
              mimeType: attachment.mimeType,
              purpose: attachment.isVideo
                  ? UploadPurposes.chatVideo
                  : UploadPurposes.chatImage,
              fileName: attachment.fileName,
              onProgress: (p) =>
                  _update(key, (m) => m.copyWith(uploadProgress: p)),
            );
        if (!ref.mounted) return;
        _update(key, (m) => m.copyWith(uploadId: uploadId));
      }
      final m = entry.message;
      final stored = await ref
          .read(messageSenderProvider)
          .send(
            SendMessagePayload(
              conversationId: _conversationId,
              clientMessageId: key,
              type: m.type,
              body: m.body,
              uploadId: uploadId,
              sharedVideoId: m.sharedVideo?.id,
              sharedProjectId: m.sharedProject?.id,
              sharedUserId: m.sharedUser?.id,
              replyToId: m.replyTo?.id,
            ),
          );
      if (!ref.mounted) return;
      if (stored != null) {
        _set((s) => s.copyWith(messages: mergeMessages(s.messages, [stored])));
      } else {
        await refreshLatest();
      }
    } on AppFailure catch (failure) {
      final offline = failure is OfflineFailure || failure is TimeoutFailure;
      _update(
        key,
        (m) => m.copyWith(
          sendState: offline ? SendState.queued : SendState.failed,
          failure: failure,
        ),
      );
      if (failure is ForbiddenFailure) {
        _set((s) => s.copyWith(sendBlocked: failure));
      }
    } finally {
      _inFlight.remove(key);
    }
  }

  // ---------------------------------------------------------------- misc

  /// Sets or clears the message being replied to.
  // ignore: use_setters_to_change_properties
  void setReplyTo(MessageView? message) => _set(
    (s) => message == null
        ? s.copyWith(clearReply: true)
        : s.copyWith(replyTo: message),
  );

  /// Deletes [message]; returns false when the request failed.
  Future<bool> deleteMessage(
    MessageView message,
    MessageDeleteScope scope,
  ) async {
    if (message.id.startsWith(ChatMessage.localPrefix)) {
      discard(message.clientMessageId ?? message.id);
      return true;
    }
    try {
      await _repo.deleteMessage(message.id, scope);
    } on AppFailure {
      return false;
    }
    _set(
      (s) => s.copyWith(
        messages: [
          for (final m in s.messages)
            if (m.message.id != message.id)
              m
            else if (scope == MessageDeleteScope.everyone)
              tombstone(m),
        ],
      ),
    );
    return true;
  }

  /// Marks the conversation read up to the newest incoming message.
  Future<void> markRead() async {
    if (!ref.mounted) return;
    final me = _me;
    String? newest;
    for (final m in state.messages) {
      if (!m.isLocal && m.message.senderId != me) {
        newest = m.message.id;
        break;
      }
    }
    if (newest == null || newest == _lastReadId) return;
    _lastReadId = newest;
    try {
      await ref
          .read(realtimeClientProvider)
          .markRead(_conversationId, upToMessageId: newest);
    } on Object {
      if (!ref.mounted) return;
      try {
        await _repo.markRead(_conversationId, upToMessageId: newest);
      } on AppFailure {
        _lastReadId = null;
        return;
      }
    }
    if (!ref.mounted) return;
    if (ref.read(conversationsProvider.exists)) {
      ref
          .read(conversationsProvider.notifier)
          .markConversationRead(_conversationId);
    }
    unawaited(ref.read(unreadMessagesProvider.notifier).refresh());
  }

  // ---------------------------------------------------------------- typing

  /// Call on every composer change: emits `typing:start` once, refreshes it
  /// at most every [typingRefresh], and `typing:stop` after [typingIdle].
  void onComposerChanged(String text) {
    if (text.trim().isEmpty) {
      stopTyping();
      return;
    }
    final realtime = ref.read(realtimeClientProvider);
    if (!_typingSent || _typingRefreshDue) {
      _typingSent = true;
      _typingRefreshDue = false;
      realtime.setTyping(_conversationId, typing: true);
      _typingKeepAlive?.cancel();
      _typingKeepAlive = Timer(typingRefresh, () => _typingRefreshDue = true);
    }
    _typingStop?.cancel();
    _typingStop = Timer(typingIdle, stopTyping);
  }

  /// Sends `typing:stop` now when a start was sent.
  void stopTyping() {
    _typingStop?.cancel();
    _typingKeepAlive?.cancel();
    if (_typingSent) {
      _typingSent = false;
      _typingRefreshDue = false;
      ref
          .read(realtimeClientProvider)
          .setTyping(_conversationId, typing: false);
    }
  }
}

/// Timeline of a conversation, by conversation id.
final chatControllerProvider =
    NotifierProvider.family<ChatController, ChatState, String>(
      ChatController.new,
    );
