import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/social/social_repository.dart';

/// Follow status implied by a server-provided [ViewerRelationship].
FollowStatus followStatusOf(ViewerRelationship? viewer) {
  if (viewer == null) return FollowStatus.none;
  if (viewer.isFollowing) return FollowStatus.following;
  if (viewer.isFollowRequested) return FollowStatus.requested;
  return FollowStatus.none;
}

/// Latest known follow status per user id, shared by every screen.
///
/// Lists and profiles render `overrides[id] ?? followStatusOf(server data)`,
/// so a follow tapped in search is immediately visible on the profile and in
/// the followers list. Changes are **optimistic**: the status flips at once
/// and is rolled back (and the failure rethrown) when the request fails.
class FollowOverrides extends Notifier<Map<String, FollowStatus>> {
  final Set<String> _inFlight = {};

  @override
  Map<String, FollowStatus> build() => const {};

  /// Effective status of [user].
  FollowStatus statusOf(UserSummary user) =>
      state[user.id] ?? followStatusOf(user.viewer);

  /// Records a status learned elsewhere (e.g. after accepting a request).
  void record(String userId, FollowStatus status) =>
      state = {...state, userId: status};

  /// Follows, unfollows or cancels a request, depending on [current].
  ///
  /// Ignored while a request for the same user is running. Throws the
  /// [AppFailure] after rolling back.
  Future<void> toggle({
    required String userId,
    required bool isPrivate,
    required FollowStatus current,
  }) async {
    if (!_inFlight.add(userId)) return;
    final repository = ref.read(socialRepositoryProvider);
    final optimistic = current == FollowStatus.none
        ? (isPrivate ? FollowStatus.requested : FollowStatus.following)
        : FollowStatus.none;
    record(userId, optimistic);
    try {
      final FollowStatus result;
      if (current == FollowStatus.none) {
        result = await repository.follow(userId);
      } else {
        await repository.unfollow(userId);
        result = FollowStatus.none;
      }
      if (ref.mounted) record(userId, result);
    } on AppFailure {
      if (ref.mounted) record(userId, current);
      rethrow;
    } finally {
      _inFlight.remove(userId);
    }
  }
}

/// Shared follow overrides.
final followOverridesProvider =
    NotifierProvider<FollowOverrides, Map<String, FollowStatus>>(
      FollowOverrides.new,
    );
