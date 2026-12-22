import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/features/discover/data/discover_repository.dart';
import 'package:nova_app/features/discover/domain/discover_models.dart';
import 'package:nova_app/shared/lists/paged_endpoints.dart';
import 'package:nova_app/shared/models/video_view.dart';

/// Sections of the Discover tab. Refreshing keeps the old data visible
/// (`AsyncValue.isRefreshing`) until the new payload arrives.
final discoverOverviewProvider =
    AsyncNotifierProvider.autoDispose<
      DiscoverOverviewNotifier,
      DiscoverOverview
    >(DiscoverOverviewNotifier.new);

/// Loads and refreshes `GET /discover/overview`.
class DiscoverOverviewNotifier extends AsyncNotifier<DiscoverOverview> {
  @override
  Future<DiscoverOverview> build() =>
      ref.read(discoverRepositoryProvider).overview();

  /// Pull-to-refresh: keeps the previous value on failure.
  Future<void> refresh() async {
    final previous = state.value;
    state = const AsyncLoading<DiscoverOverview>();
    try {
      final overview = await ref.read(discoverRepositoryProvider).overview();
      if (ref.mounted) state = AsyncData(overview);
    } on Object catch (error, stack) {
      if (!ref.mounted) rethrow;
      state = previous == null ? AsyncError(error, stack) : AsyncData(previous);
      if (previous != null) rethrow;
    }
  }
}

/// Header info of a hashtag page.
final hashtagProvider = FutureProvider.autoDispose.family<HashtagView, String>(
  (ref, tag) => ref.watch(discoverRepositoryProvider).hashtag(tag),
);

/// Active categories (filters, create flow, search filters).
final categoriesProvider = FutureProvider.autoDispose<List<CategoryView>>(
  (ref) => ref.watch(discoverRepositoryProvider).categories(),
);

/// Endpoints behind the Discover sub-screens.
abstract final class DiscoverEndpoints {
  /// Trending videos grid.
  static const trendingVideos = PagedEndpoint('/discover/trending-videos');

  /// Popular creators.
  static const popularCreators = PagedEndpoint('/discover/popular-creators');

  /// Suggested users.
  static const suggestedUsers = PagedEndpoint('/discover/suggested-users');

  /// Videos of a category.
  static PagedEndpoint category(String slug) =>
      PagedEndpoint('/categories/${Uri.encodeComponent(slug)}/videos');

  /// Videos of a hashtag.
  static PagedEndpoint hashtag(String tag) =>
      PagedEndpoint('/hashtags/${Uri.encodeComponent(tag)}/videos');
}
