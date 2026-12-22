import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/stories/presentation/widgets/stories_tray.dart';
import 'package:nova_app/features/stories/stories_providers.dart';
import 'package:nova_app/features/video_feed/presentation/controllers/feed_controller.dart';
import 'package:nova_app/features/video_feed/presentation/widgets/feed_first_load.dart';
import 'package:nova_app/features/video_feed/presentation/widgets/feed_pager.dart';
import 'package:nova_app/features/video_feed/presentation/widgets/feed_tabs.dart';
import 'package:nova_app/shared/widgets/upload_progress_chip.dart';

/// Home tab: the full-screen video feed with the For You / Following / Latest
/// switch on top. The feed extends behind the status bar; the tab state is
/// kept by the shell (`StatefulShellRoute.indexedStack`).
class HomeScreen extends ConsumerWidget {
  /// Creates the screen.
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final kind = ref.watch(selectedFeedProvider);
    // The pager is dark once videos show, and while its skeleton loads.
    final onDark = ref.watch(
      feedProvider(kind)
          .select((s) => s.items.isNotEmpty || isFeedFirstLoad(s)),
    );
    final topPadding = MediaQuery.paddingOf(context).top;
    const tabsHeight = NovaSizes.minTapTarget;
    // The stories row (flag-gated, self-hiding) sits between tabs and video.
    final showStories =
        ref.watch(storiesEnabledProvider) &&
        ref.watch(storiesFeedProvider.select((s) => s.value != null));
    final tabsBottom = topPadding + tabsHeight;
    final inset = tabsBottom + (showStories ? StoriesTray.height : 0);
    final foreground = onDark ? context.nova.onVideo : context.colors.onSurface;
    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(
        fit: StackFit.expand,
        children: [
          FeedPager(key: ValueKey(kind), source: kind, topInset: inset),
          FeedFirstLoad(source: kind),
          PositionedDirectional(
            top: topPadding,
            start: 0,
            end: 0,
            height: tabsHeight,
            child: FeedTabs(
              selected: kind,
              color: foreground,
              onSelected: (value) =>
                  ref.read(selectedFeedProvider.notifier).state = value,
            ),
          ),
          if (showStories)
            PositionedDirectional(
              top: tabsBottom,
              start: 0,
              end: 0,
              child: Material(
                color: context.colors.surface.withValues(alpha: 0.85),
                child: const StoriesTray(),
              ),
            ),
          PositionedDirectional(
            top: inset + NovaSpacing.xs,
            start: NovaSpacing.lg,
            child: const UploadProgressChip(),
          ),
        ],
      ),
    );
  }
}
