import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/shared/models/comment_view.dart';
import 'package:nova_app/shared/models/report_reason.dart';

/// Sort order of top-level comments.
enum CommentSort {
  /// Most liked first.
  top,

  /// Newest first.
  newest;

  /// Query value (`sort=top|new`).
  String get apiValue => this == top ? 'top' : 'new';
}

/// Comment endpoints (`docs/api/API_CONTRACT.md` §3.5).
abstract interface class CommentsRepository {
  /// Top-level comments of a video.
  Future<CursorPage<CommentView>> comments(
    String videoId, {
    required CommentSort sort,
    String? cursor,
  });

  /// Replies of a top-level comment.
  Future<CursorPage<CommentView>> replies(String commentId, {String? cursor});

  /// Posts a comment; [parentId] makes it a reply (the server attaches it to
  /// the top-level comment).
  Future<CommentView> post(String videoId, String body, {String? parentId});

  /// Deletes a comment.
  Future<void> delete(String commentId);

  /// Likes / unlikes; returns the new counter.
  Future<({bool liked, int likesCount})> setLiked(
    String commentId, {
    required bool like,
  });

  /// Reports a comment.
  Future<void> report(String commentId, ReportReason reason, {String? details});
}

/// [CommentsRepository] over the REST API.
class ApiCommentsRepository implements CommentsRepository {
  /// Creates the repository.
  ApiCommentsRepository(this._api);

  final ApiClient _api;

  static String _id(String id) => Uri.encodeComponent(id);

  @override
  Future<CursorPage<CommentView>> comments(
    String videoId, {
    required CommentSort sort,
    String? cursor,
  }) async => CursorPage.fromJson(
    await _api.get(
      '/videos/${_id(videoId)}/comments',
      query: {'sort': sort.apiValue, 'cursor': cursor, 'limit': 20},
    ),
    CommentView.fromJson,
  );

  @override
  Future<CursorPage<CommentView>> replies(
    String commentId, {
    String? cursor,
  }) async => CursorPage.fromJson(
    await _api.get(
      '/comments/${_id(commentId)}/replies',
      query: {'cursor': cursor, 'limit': 20},
    ),
    CommentView.fromJson,
  );

  @override
  Future<CommentView> post(
    String videoId,
    String body, {
    String? parentId,
  }) async => parseJson(
    await _api.post(
      '/videos/${_id(videoId)}/comments',
      data: {'body': body, 'parentId': ?parentId},
    ),
    CommentView.fromJson,
  );

  @override
  Future<void> delete(String commentId) async {
    await _api.delete('/comments/${_id(commentId)}');
  }

  @override
  Future<({bool liked, int likesCount})> setLiked(
    String commentId, {
    required bool like,
  }) async {
    final path = '/comments/${_id(commentId)}/like';
    final body = like ? await _api.post(path) : await _api.delete(path);
    return parseJson(
      body,
      (json) => (
        liked: (json['liked'] as bool?) ?? like,
        likesCount: (json['likesCount'] as num).toInt(),
      ),
    );
  }

  @override
  Future<void> report(
    String commentId,
    ReportReason reason, {
    String? details,
  }) async {
    await _api.post(
      '/comments/${_id(commentId)}/report',
      data: {
        'reason': reason.apiValue,
        if (details != null && details.trim().isNotEmpty)
          'details': details.trim(),
      },
    );
  }
}

/// The comments repository.
final commentsRepositoryProvider = Provider<CommentsRepository>(
  (ref) => ApiCommentsRepository(ref.watch(apiClientProvider)),
);
