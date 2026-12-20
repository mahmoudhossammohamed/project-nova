import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:nova_app/shared/models/user_summary.dart';

part 'comment_view.freezed.dart';
part 'comment_view.g.dart';

/// `CommentView.viewer`.
@freezed
abstract class CommentViewer with _$CommentViewer {
  /// Creates the viewer flags.
  const factory CommentViewer({
    @Default(false) bool liked,
    @Default(false) bool canDelete,
  }) = _CommentViewer;

  /// Decodes the API JSON.
  factory CommentViewer.fromJson(Map<String, dynamic> json) =>
      _$CommentViewerFromJson(json);
}

/// `CommentView` (`docs/api/API_CONTRACT.md` §2).
@freezed
abstract class CommentView with _$CommentView {
  /// Creates a comment.
  const factory CommentView({
    required String id,
    required String videoId,
    required UserSummary author,
    required String body,
    String? parentId,
    UserSummary? replyTo,
    @Default(0) int likesCount,
    @Default(0) int repliesCount,
    DateTime? createdAt,
    @Default(false) bool isRemoved,
    @Default(CommentViewer()) CommentViewer viewer,
  }) = _CommentView;

  /// Decodes the API JSON.
  factory CommentView.fromJson(Map<String, dynamic> json) =>
      _$CommentViewFromJson(json);
}
