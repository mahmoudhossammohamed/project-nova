import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/number_format.dart';

/// Thin scrubbable progress bar for video playback.
///
/// * Player-agnostic: feed it `position`/`duration` (and optionally
///   `buffered`) from whichever player the feature uses.
/// * Dragging or tapping reports a target through [onSeekStart],
///   [onSeekUpdate] and [onSeekEnd]; seek the player in `onSeekEnd` (and
///   pause/resume around the drag in the start/end hooks if desired).
/// * Always laid out left-to-right: a timeline is not mirrored in RTL (same
///   as system media controls).
/// * Exposed to screen readers as a slider ("Video progress, 0:12 of 0:45")
///   with increase/decrease actions that seek by [semanticStep].
/// * The visible bar is slim; the touch area is [touchHeight] (48 dp).
class VideoProgressBar extends StatefulWidget {
  /// Creates the bar.
  const VideoProgressBar({
    required this.position,
    required this.duration,
    super.key,
    this.buffered = Duration.zero,
    this.onSeekStart,
    this.onSeekUpdate,
    this.onSeekEnd,
    this.touchHeight = NovaSizes.minTapTarget,
    this.semanticStep = const Duration(seconds: 5),
  });

  /// Current playback position.
  final Duration position;

  /// Total length; the bar is empty while this is zero.
  final Duration duration;

  /// Buffered position (drawn between played and remaining).
  final Duration buffered;

  /// A drag started.
  final VoidCallback? onSeekStart;

  /// The scrub target changed.
  final ValueChanged<Duration>? onSeekUpdate;

  /// The user released (or tapped) at this position.
  final ValueChanged<Duration>? onSeekEnd;

  /// Height of the gesture area.
  final double touchHeight;

  /// Step for the accessibility increase/decrease actions.
  final Duration semanticStep;

  @override
  State<VideoProgressBar> createState() => _VideoProgressBarState();
}

class _VideoProgressBarState extends State<VideoProgressBar> {
  double? _dragFraction;

  double _fractionOf(Duration value) {
    final total = widget.duration.inMicroseconds;
    if (total <= 0) return 0;
    return (value.inMicroseconds / total).clamp(0.0, 1.0);
  }

  Duration _durationAt(double fraction) => Duration(
    microseconds: (widget.duration.inMicroseconds * fraction.clamp(0.0, 1.0))
        .round(),
  );

  double _fractionFromDx(double dx, double width) =>
      width <= 0 ? 0 : (dx / width).clamp(0.0, 1.0);

  void _seekBy(Duration delta) {
    final target = widget.position + delta;
    final clamped = target < Duration.zero
        ? Duration.zero
        : (target > widget.duration ? widget.duration : target);
    widget.onSeekEnd?.call(clamped);
  }

  @override
  Widget build(BuildContext context) {
    final nova = context.nova;
    final l10n = context.l10n;
    final dragging = _dragFraction != null;
    final played = _dragFraction ?? _fractionOf(widget.position);
    final buffered = _fractionOf(widget.buffered);
    final interactive =
        widget.onSeekEnd != null && widget.duration > Duration.zero;
    final animate = !MediaQuery.disableAnimationsOf(context);
    final shownPosition = dragging
        ? _durationAt(_dragFraction!)
        : widget.position;

    return Directionality(
      textDirection: TextDirection.ltr,
      child: Semantics(
        slider: true,
        label: l10n.videoProgressSemantics,
        value: l10n.videoProgressValue(
          formatVideoDuration(shownPosition),
          formatVideoDuration(widget.duration),
        ),
        increasedValue: formatVideoDuration(
          shownPosition + widget.semanticStep,
        ),
        decreasedValue: formatVideoDuration(
          shownPosition - widget.semanticStep,
        ),
        onIncrease: interactive ? () => _seekBy(widget.semanticStep) : null,
        onDecrease: interactive ? () => _seekBy(-widget.semanticStep) : null,
        excludeSemantics: true,
        child: LayoutBuilder(
          builder: (context, constraints) {
            final width = constraints.maxWidth;
            return GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTapUp: interactive
                  ? (d) => widget.onSeekEnd!(
                      _durationAt(_fractionFromDx(d.localPosition.dx, width)),
                    )
                  : null,
              onHorizontalDragStart: interactive
                  ? (d) {
                      widget.onSeekStart?.call();
                      setState(
                        () => _dragFraction = _fractionFromDx(
                          d.localPosition.dx,
                          width,
                        ),
                      );
                    }
                  : null,
              onHorizontalDragUpdate: interactive
                  ? (d) {
                      final fraction = _fractionFromDx(
                        d.localPosition.dx,
                        width,
                      );
                      setState(() => _dragFraction = fraction);
                      widget.onSeekUpdate?.call(_durationAt(fraction));
                    }
                  : null,
              onHorizontalDragEnd: interactive
                  ? (_) {
                      final fraction = _dragFraction ?? played;
                      setState(() => _dragFraction = null);
                      widget.onSeekEnd!(_durationAt(fraction));
                    }
                  : null,
              onHorizontalDragCancel: interactive
                  ? () => setState(() => _dragFraction = null)
                  : null,
              child: SizedBox(
                height: widget.touchHeight,
                child: Align(
                  alignment: Alignment.bottomCenter,
                  child: AnimatedContainer(
                    duration: animate ? NovaMotion.fast : Duration.zero,
                    height: dragging ? 8 : 3,
                    margin: const EdgeInsets.only(bottom: NovaSpacing.sm),
                    child: CustomPaint(
                      size: Size.infinite,
                      painter: _BarPainter(
                        played: played,
                        buffered: buffered,
                        playedColor: nova.onVideo,
                        bufferedColor: nova.onVideo.withValues(alpha: 0.45),
                        trackColor: nova.onVideo.withValues(alpha: 0.24),
                      ),
                    ),
                  ),
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}

class _BarPainter extends CustomPainter {
  const _BarPainter({
    required this.played,
    required this.buffered,
    required this.playedColor,
    required this.bufferedColor,
    required this.trackColor,
  });

  final double played;
  final double buffered;
  final Color playedColor;
  final Color bufferedColor;
  final Color trackColor;

  @override
  void paint(Canvas canvas, Size size) {
    final radius = Radius.circular(size.height / 2);
    void bar(double fraction, Color color) {
      if (fraction <= 0) return;
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromLTWH(0, 0, size.width * fraction, size.height),
          radius,
        ),
        Paint()..color = color,
      );
    }

    bar(1, trackColor);
    bar(buffered, bufferedColor);
    bar(played, playedColor);
  }

  @override
  bool shouldRepaint(_BarPainter old) =>
      old.played != played ||
      old.buffered != buffered ||
      old.playedColor != playedColor ||
      old.trackColor != trackColor;
}
