import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/nova_press_scale.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// A bordered tonal surface; optionally tappable (ripple, button semantics).
///
/// ```dart
/// NovaCard(onTap: openProject, child: ProjectSummary(...))
/// ```
class NovaCard extends StatelessWidget {
  /// Creates a card.
  const NovaCard({
    required this.child,
    super.key,
    this.onTap,
    this.padding = const EdgeInsets.all(NovaSpacing.lg),
    this.color,
    this.semanticLabel,
  });

  /// Card content.
  final Widget child;

  /// Makes the card tappable when set.
  final VoidCallback? onTap;

  /// Inner padding (use `EdgeInsetsDirectional` for RTL-aware values).
  final EdgeInsetsGeometry padding;

  /// Overrides the surface colour.
  final Color? color;

  /// Accessibility label for tappable cards that have no readable text.
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final content = Padding(padding: padding, child: child);
    final card = Card(
      color: color,
      clipBehavior: Clip.antiAlias,
      child: onTap == null
          ? content
          : Semantics(
              button: true,
              label: semanticLabel,
              child: InkWell(onTap: onTap, child: content),
            ),
    );
    return onTap == null ? card : NovaPressScale(child: card);
  }
}
