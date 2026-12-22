import 'package:material_ui/material_ui.dart';

/// Decides how a video of a given aspect ratio fills a viewport.
abstract final class VideoFrameFit {
  /// Largest fraction of the video that may be cropped to fill the viewport.
  static const double defaultMaxCrop = 0.35;

  /// Chooses between [BoxFit.cover] and [BoxFit.contain].
  ///
  /// * **Landscape / square** (`videoAspect >= 1`) → always `contain`
  ///   (letterbox; never crop what the creator framed).
  /// * **Portrait** (`videoAspect < 1`) → `cover` (fills the screen, the
  ///   edge-to-edge look of a vertical feed) as long as cropping loses at
  ///   most [maxCrop] of the picture; otherwise `contain`. Example: 9:16 on
  ///   a 9:19.5 phone loses ~18 % → cover; 4:5 on the same phone would lose
  ///   ~42 % → contain.
  ///
  /// Neither mode ever stretches the picture.
  static BoxFit resolve({
    required double videoAspect,
    required double viewportAspect,
    double maxCrop = defaultMaxCrop,
  }) {
    if (videoAspect <= 0 || viewportAspect <= 0) return BoxFit.contain;
    if (videoAspect >= 1) return BoxFit.contain;
    final shorter = videoAspect < viewportAspect ? videoAspect : viewportAspect;
    final longer = videoAspect < viewportAspect ? viewportAspect : videoAspect;
    final crop = 1 - shorter / longer;
    return crop <= maxCrop ? BoxFit.cover : BoxFit.contain;
  }
}

/// Lays out a video surface inside a (usually full-screen) frame without
/// distorting it, with optional overlays on top.
///
/// The [video] (a player texture, a poster image, a placeholder, …) is given
/// the video's own proportions and then scaled with [fit] – by default chosen
/// by [VideoFrameFit.resolve]: portrait videos fill the screen, landscape
/// ones are letterboxed on [background]. [overlay] is laid over the whole
/// frame and is **not** scaled or cropped, so controls always stay on screen.
///
/// ```dart
/// FullScreenVideoFrame(
///   aspectRatio: video.playback.aspectRatio ?? 9 / 16,
///   video: VideoPlayer(controller),
///   overlay: SafeArea(child: VideoOverlays(video: video)),
/// )
/// ```
class FullScreenVideoFrame extends StatelessWidget {
  /// Creates the frame.
  const FullScreenVideoFrame({
    required this.aspectRatio,
    required this.video,
    super.key,
    this.overlay,
    this.fit,
    this.maxCrop = VideoFrameFit.defaultMaxCrop,
    this.background = Colors.black,
  });

  /// Intrinsic width / height of the video (use `9 / 16` when unknown).
  final double aspectRatio;

  /// The video surface; it fills a box of exactly [aspectRatio].
  final Widget video;

  /// Controls drawn above the video, unscaled.
  final Widget? overlay;

  /// Force a fit instead of the automatic rule.
  final BoxFit? fit;

  /// Crop tolerance for the automatic rule.
  final double maxCrop;

  /// Letterbox colour.
  final Color background;

  @override
  Widget build(BuildContext context) {
    final safeAspect = aspectRatio.isFinite && aspectRatio > 0
        ? aspectRatio
        : 9 / 16;
    return ColoredBox(
      color: background,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final size = constraints.biggest;
          final viewportAspect = size.height > 0 && size.width.isFinite
              ? size.width / size.height
              : safeAspect;
          final resolved =
              fit ??
              VideoFrameFit.resolve(
                videoAspect: safeAspect,
                viewportAspect: viewportAspect,
                maxCrop: maxCrop,
              );
          return Stack(
            fit: StackFit.expand,
            children: [
              ClipRect(
                child: FittedBox(
                  fit: resolved,
                  child: SizedBox(
                    width: safeAspect * 1000,
                    height: 1000,
                    child: video,
                  ),
                ),
              ),
              ?overlay,
            ],
          );
        },
      ),
    );
  }
}
