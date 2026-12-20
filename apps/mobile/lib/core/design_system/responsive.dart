import 'package:flutter/widgets.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Material 3 window-size class.
enum WindowSize {
  /// Phones (< 600 dp).
  compact,

  /// Large phones in landscape, small tablets (600–839 dp).
  medium,

  /// Tablets and desktop-class windows (≥ 840 dp).
  expanded;

  /// Classifies a [width] in logical pixels.
  static WindowSize fromWidth(double width) {
    if (width >= NovaBreakpoints.expanded) return WindowSize.expanded;
    if (width >= NovaBreakpoints.medium) return WindowSize.medium;
    return WindowSize.compact;
  }
}

/// Responsive helpers on [BuildContext].
extension NovaResponsiveContext on BuildContext {
  /// The window-size class of the current window.
  WindowSize get windowSize =>
      WindowSize.fromWidth(MediaQuery.sizeOf(this).width);

  /// Whether the window is wider than a phone.
  bool get isTabletLayout => windowSize != WindowSize.compact;
}

/// Centres [child] and limits its width on tablets / large windows so lines
/// of text and forms stay readable. On phones it is a no-op.
///
/// Put it *inside* the scrollable's padding area for forms
/// (`Center` + constraint) or around whole scroll views for lists.
class MaxContentWidth extends StatelessWidget {
  /// Creates the wrapper.
  const MaxContentWidth({
    required this.child,
    super.key,
    this.maxWidth = NovaSizes.maxContentWidth,
    this.alignment = AlignmentDirectional.topCenter,
  });

  /// The constrained content.
  final Widget child;

  /// Widest allowed width in logical pixels.
  final double maxWidth;

  /// Where to place the column when the window is wider than [maxWidth].
  final AlignmentGeometry alignment;

  @override
  Widget build(BuildContext context) => Align(
    alignment: alignment,
    child: ConstrainedBox(
      constraints: BoxConstraints(maxWidth: maxWidth),
      child: child,
    ),
  );
}
