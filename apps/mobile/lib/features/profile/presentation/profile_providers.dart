import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/pagination/paged_notifier.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/features/profile/data/profile_repository.dart';
import 'package:nova_app/features/profile/domain/profile_models.dart';
import 'package:nova_app/shared/lists/paged_endpoints.dart';
import 'package:nova_app/shared/models/project_models.dart';
import 'package:nova_app/shared/social/social_repository.dart';

/// A profile by username (or id).
final profileProvider = FutureProvider.autoDispose.family<ProfileView, String>(
  (ref, username) => ref.watch(profileRepositoryProvider).profile(username),
);

/// `GET /users/:id/portfolio`.
final portfolioProvider = FutureProvider.autoDispose
    .family<PortfolioView, String>(
      (ref, userId) => ref.watch(profileRepositoryProvider).portfolio(userId),
    );

/// Endpoints of the profile tabs.
abstract final class ProfileEndpoints {
  /// A user's videos.
  static PagedEndpoint videos(String userId) =>
      PagedEndpoint('/users/$userId/videos');

  /// A user's projects.
  static PagedEndpoint projects(String userId) =>
      PagedEndpoint('/users/$userId/projects');

  /// A user's followers.
  static PagedEndpoint followers(String userId) =>
      PagedEndpoint('/users/$userId/followers');

  /// Accounts a user follows.
  static PagedEndpoint following(String userId) =>
      PagedEndpoint('/users/$userId/following');

  /// People I follow who follow [userId].
  static PagedEndpoint mutual(String userId) =>
      PagedEndpoint('/users/$userId/mutual-followers');

  /// Own saved videos.
  static const saved = PagedEndpoint('/me/saved');

  /// Own liked videos.
  static const liked = PagedEndpoint('/me/liked');

  /// Own drafts.
  static const drafts = PagedEndpoint('/me/drafts');

  /// Own blocked accounts.
  static const blocks = PagedEndpoint('/me/blocks');
}

/// Incoming follow requests with optimistic accept/reject.
class FollowRequestsNotifier
    extends AutoDisposeNotifier<PagedState<FollowRequestView>>
    with PagedLoaderMixin<FollowRequestView> {
  @override
  PagedState<FollowRequestView> build() => initPaging(ref);

  @override
  Future<CursorPage<FollowRequestView>> fetchPage(String? cursor) async {
    final body = await ref
        .read(apiClientProvider)
        .get('/me/follow-requests', query: {'limit': 20, 'cursor': cursor});
    return CursorPage.fromJson(body, FollowRequestView.fromJson);
  }

  @override
  String idOf(FollowRequestView item) => item.id;

  /// Accepts or rejects [request]; the row disappears immediately and comes
  /// back if the call fails (the failure is rethrown).
  Future<void> resolve(
    FollowRequestView request, {
    required bool accept,
  }) async {
    final index = state.items.indexWhere((r) => r.id == request.id);
    removeWhere((r) => r.id == request.id);
    final social = ref.read(socialRepositoryProvider);
    try {
      if (accept) {
        await social.acceptRequest(request.id);
      } else {
        await social.rejectRequest(request.id);
      }
    } on AppFailure {
      final items = [...state.items]
        ..insert(index.clamp(0, state.items.length), request);
      state = state.copyWith(items: items);
      rethrow;
    }
  }
}

/// Follow-request inbox.
final followRequestsProvider =
    NotifierProvider.autoDispose<
      FollowRequestsNotifier,
      PagedState<FollowRequestView>
    >(FollowRequestsNotifier.new);
