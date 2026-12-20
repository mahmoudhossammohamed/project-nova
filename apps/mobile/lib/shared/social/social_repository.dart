import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';

/// Relationship from the viewer to another account.
enum FollowStatus {
  /// Not following (and no pending request).
  none,

  /// Following.
  following,

  /// A follow request to a private account is pending.
  requested,
}

/// Social-graph calls (API contract §3.3): follow, block, report, requests.
class SocialRepository {
  /// Creates the repository.
  SocialRepository(this._api);

  final ApiClient _api;

  /// Follows [userId]; the server answers `FOLLOWING` or `REQUESTED`.
  Future<FollowStatus> follow(String userId) async {
    final json = asJsonObject(await _api.post('/users/$userId/follow'));
    return json['status'] == 'REQUESTED'
        ? FollowStatus.requested
        : FollowStatus.following;
  }

  /// Unfollows or cancels a pending request.
  Future<void> unfollow(String userId) async {
    await _api.delete('/users/$userId/follow');
  }

  /// Removes [userId] from the caller's followers.
  Future<void> removeFollower(String userId) async {
    await _api.delete('/users/$userId/followers');
  }

  /// Blocks [userId].
  Future<void> block(String userId) async {
    await _api.post('/users/$userId/block');
  }

  /// Unblocks [userId].
  Future<void> unblock(String userId) async {
    await _api.delete('/users/$userId/block');
  }

  /// Reports [userId].
  Future<void> report(
    String userId, {
    required String reason,
    String? details,
  }) async {
    await _api.post(
      '/users/$userId/report',
      data: {
        'reason': reason,
        if (details != null && details.trim().isNotEmpty)
          'details': details.trim(),
      },
    );
  }

  /// Accepts an incoming follow request.
  Future<void> acceptRequest(String requestId) async {
    await _api.post('/follow-requests/$requestId/accept');
  }

  /// Rejects an incoming follow request.
  Future<void> rejectRequest(String requestId) async {
    await _api.post('/follow-requests/$requestId/reject');
  }
}

/// The social repository (override in tests).
final socialRepositoryProvider = Provider<SocialRepository>(
  (ref) => SocialRepository(ref.watch(apiClientProvider)),
);
