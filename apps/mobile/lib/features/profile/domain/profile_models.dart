import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:nova_app/shared/models/profile_fields.dart';
import 'package:nova_app/shared/models/user_summary.dart';

part 'profile_models.freezed.dart';
part 'profile_models.g.dart';

/// Another user's profile (`ProfileView`, API contract §2): a
/// [UserSummary] plus [ProfileFields] and counters, flattened.
@freezed
abstract class ProfileView with _$ProfileView {
  /// Creates a profile.
  const factory ProfileView({
    required String id,
    required String username,
    required String displayName,
    String? avatarUrl,
    @Default(false) bool isVerified,
    @Default(false) bool isPrivate,
    ViewerRelationship? viewer,
    String? bio,
    String? coverUrl,
    String? location,
    String? website,
    String? professionalTitle,
    @Default(<SocialLink>[]) List<SocialLink> socialLinks,
    @Default(<String>[]) List<String> skills,
    @Default(<String>[]) List<String> interests,
    @Default(0) int followersCount,
    @Default(0) int followingCount,
    @Default(0) int videosCount,
    @Default(0) int likesReceived,
    DateTime? createdAt,
    @Default(true) bool canViewContent,
    @Default(0) int mutualFollowersCount,
    @Default(<UserSummary>[]) List<UserSummary> mutualFollowersPreview,
  }) = _ProfileView;

  const ProfileView._();

  /// Decodes the API JSON.
  factory ProfileView.fromJson(Map<String, dynamic> json) =>
      _$ProfileViewFromJson(json);

  /// Relationship flags (all `false` for anonymous viewers).
  ViewerRelationship get relation => viewer ?? const ViewerRelationship();

  /// Whether the signed-in viewer blocked this user.
  bool get isBlocked => relation.isBlocked;

  /// Compact summary used when sharing or listing.
  UserSummary get summary => UserSummary(
    id: id,
    username: username,
    displayName: displayName,
    avatarUrl: avatarUrl,
    isVerified: isVerified,
    isPrivate: isPrivate,
    viewer: viewer,
  );
}

/// An incoming follow request (`GET /me/follow-requests`).
@freezed
abstract class FollowRequestView with _$FollowRequestView {
  /// Creates a request.
  const factory FollowRequestView({
    required String id,
    required UserSummary requester,
    DateTime? createdAt,
  }) = _FollowRequestView;

  /// Decodes the API JSON.
  factory FollowRequestView.fromJson(Map<String, dynamic> json) =>
      _$FollowRequestViewFromJson(json);
}
