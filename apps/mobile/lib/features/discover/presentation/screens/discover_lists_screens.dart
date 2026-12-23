import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/features/discover/presentation/discover_providers.dart';
import 'package:nova_app/shared/lists/paged_endpoints.dart';
import 'package:nova_app/shared/video/feed_source.dart';
import 'package:nova_app/shared/widgets/user_list_screen.dart';
import 'package:nova_app/shared/widgets/video_grid.dart';

/// A titled paginated video grid for any [PagedEndpoint].
class VideoGridScreen extends ConsumerWidget {
  /// Creates the screen.
  const VideoGridScreen({
    required this.title,
    required this.endpoint,
    required this.emptyTitle,
    super.key,
    this.emptyMessage,
    this.header,
  });

  /// App-bar title.
  final String title;

  /// Source of the videos.
  final PagedEndpoint endpoint;

  /// Empty-state headline.
  final String emptyTitle;

  /// Empty-state body.
  final String? emptyMessage;

  /// Optional content shown above the grid.
  final Widget? header;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(pagedVideosProvider(endpoint));
    final notifier = ref.read(pagedVideosProvider(endpoint).notifier);
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: SafeArea(
        child: MaxContentWidth(
          child: Column(
            children: [
              ?header,
              Expanded(
                child: PagedVideoGrid(
                  state: state,
                  onRefresh: notifier.refresh,
                  onLoadMore: notifier.loadMore,
                  onRetry: notifier.retry,
                  heroList: endpoint,
                  onVideoTap: (video) => context.push(
                    AppRoutes.video(video.id),
                    extra: VideoListSource(endpoint, startVideoId: video.id),
                  ),
                  empty: EmptyState(
                    icon: Icons.video_library_outlined,
                    title: emptyTitle,
                    message: emptyMessage,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// `/discover/trending` – trending videos.
class TrendingVideosScreen extends StatelessWidget {
  /// Creates the screen.
  const TrendingVideosScreen({super.key});

  @override
  Widget build(BuildContext context) => VideoGridScreen(
    title: context.l10n.discoverTrendingVideos,
    endpoint: DiscoverEndpoints.trendingVideos,
    emptyTitle: context.l10n.discoverNoVideosTitle,
    emptyMessage: context.l10n.discoverNoVideosBody,
  );
}

/// Category videos.
class CategoryScreen extends ConsumerWidget {
  /// Creates the screen for [slug].
  const CategoryScreen({required this.slug, super.key});

  /// Category slug.
  final String slug;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final categories = ref.watch(categoriesProvider).value;
    final name = categories
        ?.where((c) => c.slug == slug)
        .map((c) => c.name)
        .firstOrNull;
    return VideoGridScreen(
      title: name ?? slug,
      endpoint: DiscoverEndpoints.category(slug),
      emptyTitle: context.l10n.discoverNoVideosTitle,
      emptyMessage: context.l10n.discoverNoVideosBody,
    );
  }
}

/// Hashtag videos with the video count in the header.
class HashtagScreen extends ConsumerWidget {
  /// Creates the screen for [tag] (without `#`).
  const HashtagScreen({required this.tag, super.key});

  /// Hashtag text.
  final String tag;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final info = ref.watch(hashtagProvider(tag)).value;
    return VideoGridScreen(
      title: '#$tag',
      endpoint: DiscoverEndpoints.hashtag(tag),
      emptyTitle: l10n.discoverNoVideosTitle,
      emptyMessage: l10n.discoverNoVideosBody,
      header: info == null
          ? null
          : Padding(
              padding: const EdgeInsetsDirectional.all(16),
              child: Align(
                alignment: AlignmentDirectional.centerStart,
                child: Text(l10n.hashtagVideoCount(info.videosCount)),
              ),
            ),
    );
  }
}

/// Popular creators list.
class PopularCreatorsScreen extends StatelessWidget {
  /// Creates the screen.
  const PopularCreatorsScreen({super.key});

  @override
  Widget build(BuildContext context) => UserListScreen(
    title: context.l10n.discoverPopularCreators,
    endpoint: DiscoverEndpoints.popularCreators,
    emptyTitle: context.l10n.userListEmptyTitle,
  );
}

/// Suggested users list.
class SuggestedUsersScreen extends StatelessWidget {
  /// Creates the screen.
  const SuggestedUsersScreen({super.key});

  @override
  Widget build(BuildContext context) => UserListScreen(
    title: context.l10n.discoverSuggestedUsers,
    endpoint: DiscoverEndpoints.suggestedUsers,
    emptyTitle: context.l10n.userListEmptyTitle,
  );
}
