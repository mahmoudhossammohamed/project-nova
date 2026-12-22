import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// The heart that pops where a video was double-tapped, then rises and fades.
/// It wears the brand gradient, not the plain "like" red.
///
/// With "reduce motion" it only fades. Calls [onDone] when it has gone.
class LikeBurst extends StatefulWidget {
  /// Creates a burst.
  const LikeBurst({required this.onDone, super.key});

  /// Remove the burst now.
  final VoidCallback onDone;

  /// Width and height of the heart.
  static const double size = 112;

  @override
  State<LikeBurst> createState() => _LikeBurstState();
}

class _LikeBurstState extends State<LikeBurst>
    with SingleTickerProviderStateMixin {
  // "preserve": reduce motion must not squeeze the heart into a blink.
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: NovaMotion.slow * 2,
    animationBehavior: AnimationBehavior.preserve,
  );

  @override
  void initState() {
    super.initState();
    _controller.forward().then((_) {
      if (mounted) widget.onDone();
    }).ignore();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final gradient = context.nova.brandGradient;
    final direction = Directionality.of(context);
    final still = MediaQuery.disableAnimationsOf(context);
    return ExcludeSemantics(
      child: AnimatedBuilder(
        animation: _controller,
        child: ShaderMask(
          blendMode: BlendMode.srcIn,
          shaderCallback: (bounds) =>
              gradient.createShader(bounds, textDirection: direction),
          child: const Icon(
            Icons.favorite_rounded,
            size: LikeBurst.size,
            color: Colors.white,
          ),
        ),
        builder: (context, child) {
          final t = _controller.value;
          // First half pops in, second half rises and fades.
          final pop = Curves.easeOutBack.transform((t * 2).clamp(0.0, 1.0));
          final leave = (t * 2 - 1).clamp(0.0, 1.0);
          return Opacity(
            opacity: 1 - leave,
            child: Transform.translate(
              offset: Offset(0, still ? 0 : -32 * leave),
              child: Transform.scale(
                scale: still ? 1 : 0.4 + 0.6 * pop,
                child: child,
              ),
            ),
          );
        },
      ),
    );
  }
}
