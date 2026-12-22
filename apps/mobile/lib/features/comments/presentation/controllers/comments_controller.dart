import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/pagination/paged_notifier.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/comments/data/comments_repository.dart';
import 'package:nova_app/shared/models/comment_view.dart';
import 'package:nova_app/shared/models/report_reason.dart';
import 'package:nova_app/shared/models/user_summary.dart';

/// Identifies one list of top-level comments.
typedef CommentsKey = ({String videoId, CommentSort sort});

/// Optimistic like / delete shared by the top-level list and the reply lists.
mixin CommentActions on PagedLoaderMixin<CommentView> {
  /// Repository used for the calls.
  CommentsRepository get repository;

  final Set<String> _liking = {};

  /// Likes / unlikes [id]; reverts and returns the failure on error.
  Future<AppFailure?> toggleLike(String id) async {
    final comment = state.items.where((c) => c.id == id).firstOrNull;
    if (comment == null || comment.id.startsWith(localCommentPrefix)) {
      return null;
    }
    if (!_liking.add(id)) return null;
    final wasLiked = comment.viewer.liked;
    final before = comment.likesCount;
    updateItem(
      id,
      (c) => c.copyWith(
        likesCount: (before + (wasLiked ? -1 : 1)).clamp(0, 1 << 31),
        viewer: c.viewer.copyWith(liked: !wasLiked),
      ),
    );
    try {
      final result = await repository.setLiked(id, like: !wasLiked);
      if (!ref.mounted) return null;
      updateItem(
        id,
        (c) => c.copyWith(
          likesCount: result.likesCount,
          viewer: c.viewer.copyWith(liked: result.liked),
        ),
      );
      return null;
    } on AppFailure catch (failure) {
      if (!ref.mounted) return failure;
      updateItem(
        id,
        (c) => c.copyWith(
          likesCount: before,
          viewer: c.viewer.copyWith(liked: wasLiked),
        ),
      );
      return failure;
    } finally {
      _liking.remove(id);
    }
  }

  /// Removes [id] immediately and restores it at the same position when the
  /// server refuses. Returns the failure, if any.
  Future<AppFailure?> deleteComment(String id) async {
    final index = state.items.indexWhere((c) => c.id == id);
    if (index < 0) return null;
    final removed = state.items[index];
    removeWhere((c) => c.id == id);
    try {
      await repository.delete(id);
      return null;
    } on AppFailure catch (failure) {
      if (!ref.mounted) return failure;
      final items = [...state.items]
        ..insert(index.clamp(0, state.items.length), removed);
      state = state.copyWith(items: items);
      return failure;
    }
  }
}

/// Prefix of ids of comments that exist only locally (not yet confirmed).
const localCommentPrefix = 'local-';

/// Top-level comments of one video in one sort order.
class CommentsNotifier extends Notifier<PagedState<CommentView>>
    with PagedLoaderMixin<CommentView>, CommentActions {
  CommentsNotifier(this.arg);
  final CommentsKey arg;

  int _localSeq = 0;

  @override
  PagedState<CommentView> build() => initPaging(ref);

  @override
  CommentsRepository get repository => ref.read(commentsRepositoryProvider);

  @override
  Future<CursorPage<CommentView>> fetchPage(String? cursor) =>
      repository.comments(arg.videoId, sort: arg.sort, cursor: cursor);

  @override
  String idOf(CommentView item) => item.id;

  /// Posts a top-level comment optimistically. Returns the failure (the
  /// placeholder is removed again) or `null`.
  Future<AppFailure?> post(String body) async {
    final me = ref.read(currentUserProvider);
    final localId = '$localCommentPrefix${_localSeq++}';
    if (me != null) {
      prepend(
        CommentView(
          id: localId,
          videoId: arg.videoId,
          body: body,
          createdAt: DateTime.now(),
          author: UserSummary(
            id: me.id,
            username: me.username,
            displayName: me.profile.displayName,
            avatarUrl: me.profile.avatarUrl,
            isVerified: me.isVerified,
          ),
          viewer: const CommentViewer(canDelete: true),
        ),
      );
    }
    try {
      final created = await repository.post(arg.videoId, body);
      if (!ref.mounted) return null;
      if (me != null) {
        updateItem(localId, (_) => created);
      } else {
        prepend(created);
      }
      return null;
    } on AppFailure catch (failure) {
      if (ref.mounted) removeWhere((c) => c.id == localId);
      return failure;
    }
  }

  /// A reply was added under [commentId]: keep its counter in sync.
  void bumpReplies(String commentId, int delta) => updateItem(
    commentId,
    (c) => c.copyWith(repliesCount: (c.repliesCount + delta).clamp(0, 1 << 31)),
  );
}

/// Replies of one top-level comment (oldest first, loaded on demand).
class RepliesNotifier extends Notifier<PagedState<CommentView>>
    with PagedLoaderMixin<CommentView>, CommentActions {
  RepliesNotifier(this.arg);
  final String arg;

  @override
  PagedState<CommentView> build() => initPaging(ref);

  @override
  CommentsRepository get repository => ref.read(commentsRepositoryProvider);

  @override
  Future<CursorPage<CommentView>> fetchPage(String? cursor) =>
      repository.replies(arg, cursor: cursor);

  @override
  String idOf(CommentView item) => item.id;

  /// Adds a confirmed reply at the end of the loaded replies.
  void append(CommentView reply) {
    if (!state.hasLoaded || state.items.any((c) => c.id == reply.id)) return;
    state = state.copyWith(items: [...state.items, reply]);
  }
}

/// Top-level comments provider.
final commentsProvider = NotifierProvider.autoDispose
    .family<CommentsNotifier, PagedState<CommentView>, CommentsKey>(
      CommentsNotifier.new,
    );

/// Replies provider (key: top-level comment id).
final repliesProvider = NotifierProvider.autoDispose
    .family<RepliesNotifier, PagedState<CommentView>, String>(
      RepliesNotifier.new,
    );

/// Posts a reply to [target] and files it under its top-level comment.
/// Returns the failure or `null`.
Future<AppFailure?> postReply(
  WidgetRef ref, {
  required CommentsKey key,
  required CommentView target,
  required String body,
}) async {
  final topLevelId = target.parentId ?? target.id;
  try {
    final created = await ref
        .read(commentsRepositoryProvider)
        .post(key.videoId, body, parentId: target.id);
    if (!ref.context.mounted) return null;
    ref.read(commentsProvider(key).notifier).bumpReplies(topLevelId, 1);
    if (ref.read(repliesProvider(topLevelId).exists)) {
      ref.read(repliesProvider(topLevelId).notifier).append(created);
    }
    return null;
  } on AppFailure catch (failure) {
    return failure;
  }
}

/// Reports [comment]; returns the failure or `null`.
Future<AppFailure?> reportComment(
  WidgetRef ref,
  CommentView comment,
  ReportReason reason, {
  String? details,
}) async {
  try {
    await ref
        .read(commentsRepositoryProvider)
        .report(comment.id, reason, details: details);
    return null;
  } on AppFailure catch (failure) {
    return failure;
  }
}
