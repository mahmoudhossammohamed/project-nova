import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/failure_messages.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/shared/models/video_view.dart';

/// Grid delegate used by every video grid (2 columns on phones, more on
/// wide screens).
SliverGridDelegate videoGridDelegate(BuildContext context) =>
    const SliverGridDelegateWithMaxCrossAxisExtent(
      maxCrossAxisExtent: 220,
      mainAxisSpacing: NovaSpacing.sm,
      crossAxisSpacing: NovaSpacing.sm,
      childAspectRatio: 3 / 4,
    );

/// Sliver that renders the states of a paged video list: skeleton grid,
/// blocking error, empty placeholder, thumbnails and a footer (spinner or
/// inline retry). Pair it with [LoadMoreOnScroll].
class VideoGridSliver extends StatefulWidget {
  /// Creates the sliver.
  const VideoGridSliver({
    required this.state,
    required this.onRetry,
    required this.empty,
    super.key,
    this.onVideoTap,
    this.heroList,
    this.padding = const EdgeInsetsDirectional.fromSTEB(
      NovaSpacing.sm,
      NovaSpacing.sm,
      NovaSpacing.sm,
      NovaSpacing.xxl,
    ),
  });

  /// Paging state to render.
  final PagedState<VideoView> state;

  /// Retries the failed operation.
  final VoidCallback onRetry;

  /// Shown when the list loaded but is empty.
  final Widget empty;

  /// Overrides "open the video".
  final void Function(VideoView video)? onVideoTap;

  /// The list these videos come from, when [onVideoTap] opens the viewer on
  /// it: the tapped cover then flies there and back.
  final Object? heroList;

  /// Space around the grid.
  final EdgeInsetsGeometry padding;

  @override
  State<VideoGridSliver> createState() => _VideoGridSliverState();
}

class _VideoGridSliverState extends State<VideoGridSliver> {
  /// The last tile tapped: the only one that flies, so that navigating
  /// between grids sharing a video never does.
  String? _opened;

  void _open(VideoView video) {
    if (widget.heroList != null) setState(() => _opened = video.id);
    final onVideoTap = widget.onVideoTap;
    if (onVideoTap != null) {
      onVideoTap(video);
    } else {
      context.push(AppRoutes.video(video.id));
    }
  }

  Widget _tile(BuildContext context, VideoView video) {
    final list = widget.heroList;
    final card = VideoThumbnailCard(
      thumbnailUrl: video.playback.thumbnailUrl,
      duration: video.duration,
      viewCount: video.stats.views,
      caption: video.caption,
      heroTag: list == null ? null : videoHeroTag(list, video.id),
      onTap: () => _open(video),
    );
    return HeroMode(enabled: video.id == _opened, child: card);
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.state;
    final padding = widget.padding;
    if (state.isLoadingFirst || (!state.hasLoaded && state.error == null)) {
      return SliverPadding(
        padding: padding,
        sliver: SliverGrid.builder(
          gridDelegate: videoGridDelegate(context),
          itemCount: 6,
          itemBuilder: (_, _) =>
              const NovaShimmer(child: NovaSkeleton.expand(radius: 12)),
        ),
      );
    }
    if (state.hasBlockingError) {
      return SliverFillRemaining(
        child: ErrorState(failure: state.error!, onRetry: widget.onRetry),
      );
    }
    if (state.isEmpty) {
      return SliverFillRemaining(child: widget.empty);
    }
    return SliverMainAxisGroup(
      slivers: [
        SliverPadding(
          padding: padding,
          sliver: SliverGrid.builder(
            gridDelegate: videoGridDelegate(context),
            itemCount: state.items.length,
            itemBuilder: (context, index) => _tile(context, state.items[index]),
          ),
        ),
        if (state.isLoadingMore || state.hasInlineError)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.all(NovaSpacing.lg),
              child: state.hasInlineError
                  ? Column(
                      children: [
                        Text(
                          state.error!.localizedMessage(context.l10n),
                          textAlign: TextAlign.center,
                          style: context.text.bodyMedium?.copyWith(
                            color: context.colors.onSurfaceVariant,
                          ),
                        ),
                        const SizedBox(height: NovaSpacing.sm),
                        NovaButton(
                          label: context.l10n.commonRetry,
                          onPressed: widget.onRetry,
                          variant: NovaButtonVariant.secondary,
                          size: NovaButtonSize.small,
                          expand: false,
                        ),
                      ],
                    )
                  : Center(
                      child: Semantics(
                        label: context.l10n.commonLoading,
                        child: const SizedBox.square(
                          dimension: 24,
                          child: CircularProgressIndicator(strokeWidth: 2.5),
                        ),
                      ),
                    ),
            ),
          ),
      ],
    );
  }
}

/// Calls [onLoadMore] when the nested scroll view comes within
/// [threshold] of its end.
class LoadMoreOnScroll extends StatelessWidget {
  /// Creates the wrapper.
  const LoadMoreOnScroll({
    required this.canLoadMore,
    required this.onLoadMore,
    required this.child,
    super.key,
    this.threshold = 320,
  });

  /// Whether another page can be requested right now.
  final bool canLoadMore;

  /// Requests the next page.
  final VoidCallback onLoadMore;

  /// The scroll view.
  final Widget child;

  /// Distance from the end (logical pixels) that triggers loading.
  final double threshold;

  @override
  Widget build(BuildContext context) =>
      NotificationListener<ScrollMetricsNotification>(
        onNotification: (n) {
          if (n.metrics.extentAfter < threshold && canLoadMore) onLoadMore();
          return false;
        },
        child: NotificationListener<ScrollNotification>(
          onNotification: (n) {
            if (n.metrics.axis == Axis.vertical &&
                n.metrics.extentAfter < threshold &&
                canLoadMore) {
              onLoadMore();
            }
            return false;
          },
          child: child,
        ),
      );
}

/// A refreshable, paginated full-screen video grid.
class PagedVideoGrid extends StatelessWidget {
  /// Creates the grid.
  const PagedVideoGrid({
    required this.state,
    required this.onRefresh,
    required this.onLoadMore,
    required this.onRetry,
    required this.empty,
    super.key,
    this.onVideoTap,
    this.heroList,
  });

  /// Paging state.
  final PagedState<VideoView> state;

  /// Pull-to-refresh.
  final Future<void> Function() onRefresh;

  /// Next page.
  final VoidCallback onLoadMore;

  /// Retry after a failure.
  final VoidCallback onRetry;

  /// Empty placeholder.
  final Widget empty;

  /// Overrides "open the video".
  final void Function(VideoView video)? onVideoTap;

  /// See [VideoGridSliver.heroList].
  final Object? heroList;

  @override
  Widget build(BuildContext context) => RefreshIndicator(
    onRefresh: onRefresh,
    child: LoadMoreOnScroll(
      canLoadMore: state.canLoadMore,
      onLoadMore: onLoadMore,
      child: CustomScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        slivers: [
          VideoGridSliver(
            state: state,
            onRetry: onRetry,
            empty: empty,
            onVideoTap: onVideoTap,
            heroList: heroList,
          ),
        ],
      ),
    ),
  );
}
