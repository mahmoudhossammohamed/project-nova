import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Instant press feedback: the child shrinks a little the moment a finger
/// lands, before any gesture is recognised (ink waits to rule out a scroll),
/// and springs back on release or as soon as the finger starts to drag.
///
/// Only visual: the child still handles the tap. Respects "reduce motion".
class NovaPressScale extends StatefulWidget {
  /// Adds the feedback to [child].
  const NovaPressScale({
    required this.child,
    super.key,
    this.enabled = true,
    this.scale = 0.96,
  });

  /// Tappable content.
  final Widget child;

  /// `false` for disabled controls.
  final bool enabled;

  /// Size while pressed.
  final double scale;

  @override
  State<NovaPressScale> createState() => _NovaPressScaleState();
}

class _NovaPressScaleState extends State<NovaPressScale> {
  /// Where the finger landed, while pressed.
  Offset? _down;

  void _release() {
    // A finger can lift after the widget has left the tree.
    if (mounted && _down != null) setState(() => _down = null);
  }

  @override
  Widget build(BuildContext context) {
    final pressed =
        _down != null &&
        widget.enabled &&
        !MediaQuery.disableAnimationsOf(context);
    return Listener(
      onPointerDown: (event) {
        if (widget.enabled) setState(() => _down = event.position);
      },
      onPointerMove: (event) {
        final down = _down;
        if (down != null && (event.position - down).distance > kTouchSlop) {
          _release();
        }
      },
      onPointerUp: (_) => _release(),
      onPointerCancel: (_) => _release(),
      child: AnimatedScale(
        scale: pressed ? widget.scale : 1,
        duration: NovaMotion.fast,
        curve: NovaMotion.standard,
        child: widget.child,
      ),
    );
  }
}
