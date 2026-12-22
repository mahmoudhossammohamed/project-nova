import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/video/full_screen_video_frame.dart';
import 'package:nova_app/core/media/nova_image_provider.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Hero tag of a video's cover, shared by its tile in the grid of [list] and
/// its full-screen page.
Object videoHeroTag(Object list, String videoId) => (list, videoId);

/// Videos below this scope were opened from a grid of [list], so their covers
/// can fly back to its tiles.
class VideoHeroScope extends InheritedWidget {
  /// Creates the scope.
  const VideoHeroScope({required this.list, required super.child, super.key});

  /// Identifies the list of videos.
  final Object list;

  /// The list of the closest scope, or `null`.
  static Object? listOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<VideoHeroScope>()?.list;

  @override
  bool updateShouldNotify(VideoHeroScope oldWidget) => oldWidget.list != list;
}

/// The full-screen end of the flight between a grid tile and its video: the
/// tile's cover grows into the page and loses its rounded corners.
class VideoCoverHero extends StatelessWidget {
  /// Creates the full-screen end. [aspectRatio] is the video's.
  const VideoCoverHero({
    required this.list,
    required this.videoId,
    required this.thumbnailUrl,
    required this.aspectRatio,
    required this.child,
    super.key,
  });

  /// The list of the grid it was opened from.
  final Object list;

  /// Video shown.
  final String videoId;

  /// The cover that flies.
  final String? thumbnailUrl;

  /// Width / height of the video.
  final double aspectRatio;

  /// The full-screen picture.
  final Widget child;

  @override
  Widget build(BuildContext context) {
    // The tile crops to fill, so fly only when the page does too; a
    // letterboxed video would jump at the end.
    final fills =
        VideoFrameFit.resolve(
          videoAspect: aspectRatio,
          viewportAspect: MediaQuery.sizeOf(context).aspectRatio,
        ) ==
        BoxFit.cover;
    return HeroMode(
      enabled: fills && thumbnailUrl != null,
      child: Hero(
        tag: videoHeroTag(list, videoId),
        flightShuttleBuilder: _shuttle,
        child: child,
      ),
    );
  }

  Widget _shuttle(
    BuildContext context,
    Animation<double> animation,
    HeroFlightDirection direction,
    BuildContext from,
    BuildContext to,
  ) {
    final url = thumbnailUrl;
    final decoded = url == null ? null : NovaImageProvider.inMemory(url);
    final tile = (direction == HeroFlightDirection.push ? from : to).widget;
    return AnimatedBuilder(
      animation: animation,
      // The tile's own child only if its picture left memory.
      child: decoded == null
          ? (tile as Hero).child
          : Image(
              image: decoded,
              fit: BoxFit.cover,
              excludeFromSemantics: true,
            ),
      // 0 at the tile, 1 full screen, in both directions.
      builder: (context, child) => ClipRRect(
        key: const ValueKey('video-cover-flight'),
        borderRadius: BorderRadius.lerp(
          NovaRadii.mdAll,
          BorderRadius.zero,
          animation.value,
        )!,
        child: child,
      ),
    );
  }
}
