import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/features/video_feed/presentation/controllers/feed_controller.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/feed_source.dart';

/// The first page is still on its way: nothing to show, and neither an error
/// nor an empty result yet. Refreshing an empty feed is not a first load.
bool isFeedFirstLoad(PagedState<VideoView> state) =>
    state.items.isEmpty &&
    !state.hasBlockingError &&
    !state.isEmpty &&
    !state.isRefreshing;

/// Covers the pager's list placeholder with a video-shaped skeleton while the
/// first page of [source] loads. Place it right above the pager in a `Stack`.
class FeedFirstLoad extends ConsumerWidget {
  /// Creates the cover for [source].
  const FeedFirstLoad({required this.source, super.key});

  /// Feed being loaded.
  final FeedSource source;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!ref.watch(feedProvider(source).select(isFeedFirstLoad))) {
      return const SizedBox.shrink();
    }
    // Screen readers get this "Loading…", not the hidden list's; touches
    // still reach the pager (pull to refresh).
    return const BlockSemantics(
      child: IgnorePointer(child: NovaFeedSkeleton()),
    );
  }
}
