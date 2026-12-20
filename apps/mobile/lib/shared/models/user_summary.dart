import 'package:freezed_annotation/freezed_annotation.dart';

part 'user_summary.freezed.dart';
part 'user_summary.g.dart';

/// How the signed-in user relates to another user (`UserSummary.viewer`).
@freezed
abstract class ViewerRelationship with _$ViewerRelationship {
  /// Creates the relationship flags; every flag defaults to `false`.
  const factory ViewerRelationship({
    @Default(false) bool isFollowing,
    @Default(false) bool isFollowedBy,
    @Default(false) bool isFollowRequested,
    @Default(false) bool isBlocked,
    @Default(false) bool isMutual,
  }) = _ViewerRelationship;

  /// Decodes the API JSON.
  factory ViewerRelationship.fromJson(Map<String, dynamic> json) =>
      _$ViewerRelationshipFromJson(json);
}

/// Compact public user card used in lists, comments, video authors…
/// (`UserSummary` in `docs/api/API_CONTRACT.md` §2).
@freezed
abstract class UserSummary with _$UserSummary {
  /// Creates a summary.
  const factory UserSummary({
    required String id,
    required String username,
    required String displayName,
    String? avatarUrl,
    @Default(false) bool isVerified,
    @Default(false) bool isPrivate,
    ViewerRelationship? viewer,
  }) = _UserSummary;

  /// Decodes the API JSON.
  factory UserSummary.fromJson(Map<String, dynamic> json) =>
      _$UserSummaryFromJson(json);
}
