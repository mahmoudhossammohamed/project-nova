import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/video/video_hero.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/video_feed/presentation/controllers/feed_controller.dart';
import 'package:nova_app/features/video_feed/presentation/widgets/feed_first_load.dart';
import 'package:nova_app/features/video_feed/presentation/widgets/feed_pager.dart';
import 'package:nova_app/shared/video/feed_source.dart';

/// Full-screen viewer behind `/v/:id`: a deep link opens one video
/// ([SingleVideoSource]); a tap in a grid (category, hashtag, trending, …)
/// opens the grid's videos at the tapped one ([VideoListSource], passed as
/// the route `extra`). It is the same [FeedPager] as the Home feed.
class VideoViewerScreen extends ConsumerWidget {
  /// Creates the viewer of [videoId]. [list] makes it swipe through the
  /// videos of a grid.
  const VideoViewerScreen({required this.videoId, super.key, this.list});

  /// Video to open.
  final String videoId;

  /// Grid the video was opened from, if any.
  final VideoListSource? list;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final source = list ?? SingleVideoSource(videoId);
    // Dark over videos and the loading skeleton; the empty and error states
    // use the theme's surface.
    final onDark = ref.watch(
      feedProvider(source)
          .select((s) => s.items.isNotEmpty || isFeedFirstLoad(s)),
    );
    final topPadding = MediaQuery.paddingOf(context).top;
    final endpoint = list?.endpoint;
    Widget pager = FeedPager(
      source: source,
      topInset: topPadding + NovaSizes.minTapTarget,
      activePath: AppRoutes.video(videoId),
      initialVideoId: videoId,
    );
    // Opened from a grid: the covers fly back to its tiles.
    if (endpoint != null) {
      pager = VideoHeroScope(list: endpoint, child: pager);
    }
    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(
        fit: StackFit.expand,
        children: [
          pager,
          FeedFirstLoad(source: source),
          PositionedDirectional(
            top: topPadding,
            start: NovaSpacing.xs,
            child: IconButton(
              tooltip: MaterialLocalizations.of(context).backButtonTooltip,
              icon: Icon(
                Icons.arrow_back_rounded,
                color: onDark ? context.nova.onVideo : context.colors.onSurface,
              ),
              onPressed: () =>
                  context.canPop() ? context.pop() : context.go(AppRoutes.home),
            ),
          ),
        ],
      ),
    );
  }
}
