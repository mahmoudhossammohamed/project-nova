import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Animates a light sweep over every [NovaSkeleton] below it (one shared
/// controller, so all placeholders shimmer in sync).
///
/// Respects the OS "reduce motion" setting (static placeholders). The
/// animation repeats forever, so in widget tests use `tester.pump(duration)`
/// instead of `pumpAndSettle`, or pass `enabled: false`.
class NovaShimmer extends StatefulWidget {
  /// Creates the shimmer scope.
  const NovaShimmer({required this.child, super.key, this.enabled = true});

  /// Skeleton content.
  final Widget child;

  /// Turn the animation off (tests, gallery).
  final bool enabled;

  @override
  State<NovaShimmer> createState() => _NovaShimmerState();
}

class _NovaShimmerState extends State<NovaShimmer>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: NovaMotion.shimmer,
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncAnimation();
  }

  @override
  void didUpdateWidget(NovaShimmer oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncAnimation();
  }

  void _syncAnimation() {
    final animate = widget.enabled && !MediaQuery.disableAnimationsOf(context);
    if (animate && !_controller.isAnimating) {
      _controller.repeat();
    } else if (!animate && _controller.isAnimating) {
      _controller.stop();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final nova = context.nova;
    final direction = Directionality.of(context);
    return Semantics(
      container: true,
      label: context.l10n.commonLoading,
      excludeSemantics: true,
      // The sweep repaints every frame; keep the rest of the screen still.
      child: RepaintBoundary(
        child: AnimatedBuilder(
          animation: _controller,
          child: widget.child,
          builder: (context, child) => ShaderMask(
            blendMode: BlendMode.srcATop,
            shaderCallback: (bounds) => LinearGradient(
              begin: AlignmentDirectional.centerStart,
              end: AlignmentDirectional.centerEnd,
              colors: [
                nova.skeletonBase,
                nova.skeletonHighlight,
                nova.skeletonBase,
              ],
              stops: const [0.25, 0.5, 0.75],
              transform: _SlideGradient(-1 + 2 * _controller.value),
            ).createShader(bounds, textDirection: direction),
            child: child,
          ),
        ),
      ),
    );
  }
}

class _SlideGradient extends GradientTransform {
  const _SlideGradient(this.slide);

  final double slide;

  @override
  Matrix4? transform(Rect bounds, {TextDirection? textDirection}) {
    final sign = textDirection == TextDirection.rtl ? -1 : 1;
    return Matrix4.translationValues(bounds.width * slide * sign, 0, 0);
  }
}

/// A placeholder rectangle painted in the skeleton colour.
class NovaSkeleton extends StatelessWidget {
  /// Creates a rectangle of [width] × [height] (default: a text line).
  const NovaSkeleton({
    super.key,
    this.width,
    this.height = 14,
    this.radius = NovaRadii.xs,
  });

  /// Fills the parent's box (e.g. inside an `AspectRatio`).
  const NovaSkeleton.expand({super.key, this.radius = 0})
    : width = double.infinity,
      height = double.infinity;

  /// Circular placeholder (avatars).
  const NovaSkeleton.circle({required double size, super.key})
    : width = size,
      height = size,
      radius = NovaRadii.full;

  /// Width; `null` takes the parent's width.
  final double? width;

  /// Height.
  final double height;

  /// Corner radius.
  final double radius;

  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: context.nova.skeletonBase,
      borderRadius: BorderRadius.circular(radius),
    ),
    child: SizedBox(width: width, height: height),
  );
}

/// A paragraph of skeleton lines (the last one shorter).
class NovaSkeletonLines extends StatelessWidget {
  /// Creates [lines] placeholder lines.
  const NovaSkeletonLines({super.key, this.lines = 3, this.lineHeight = 12});

  /// Number of lines.
  final int lines;

  /// Height of each line.
  final double lineHeight;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    mainAxisSize: MainAxisSize.min,
    children: [
      for (var i = 0; i < lines; i++) ...[
        if (i > 0) const SizedBox(height: NovaSpacing.sm),
        FractionallySizedBox(
          widthFactor: i == lines - 1 && lines > 1 ? 0.6 : 1,
          child: NovaSkeleton(height: lineHeight),
        ),
      ],
    ],
  );
}

/// An avatar + two lines row, the standard list-item placeholder.
class NovaSkeletonListTile extends StatelessWidget {
  /// Creates the placeholder row.
  const NovaSkeletonListTile({super.key});

  @override
  Widget build(BuildContext context) => const Padding(
    padding: EdgeInsetsDirectional.symmetric(
      horizontal: NovaSpacing.lg,
      vertical: NovaSpacing.md,
    ),
    child: Row(
      children: [
        NovaSkeleton.circle(size: 44),
        SizedBox(width: NovaSpacing.md),
        Expanded(child: NovaSkeletonLines(lines: 2)),
      ],
    ),
  );
}

/// A shimmering list of [NovaSkeletonListTile]s for first-page loads.
class NovaSkeletonList extends StatelessWidget {
  /// Creates the list placeholder.
  const NovaSkeletonList({super.key, this.itemCount = 8});

  /// Number of placeholder rows.
  final int itemCount;

  @override
  Widget build(BuildContext context) => NovaShimmer(
    child: ListView.builder(
      physics: const NeverScrollableScrollPhysics(),
      itemCount: itemCount,
      itemBuilder: (_, _) => const NovaSkeletonListTile(),
    ),
  );
}
