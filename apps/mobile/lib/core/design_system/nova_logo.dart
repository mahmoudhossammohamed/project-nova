import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';

/// The brand mark: a gradient rounded square with a stylised "N" arc.
/// Purely decorative by default; pass [semanticLabel] to expose it.
class NovaLogoMark extends StatelessWidget {
  /// Creates the logo at [size] dp.
  const NovaLogoMark({super.key, this.size = 72, this.semanticLabel});

  /// Edge length in dp.
  final double size;

  /// Accessibility label; `null` (default) hides it from screen readers,
  /// `true`-like usage: `semanticLabel: context.l10n.authLogoSemantics`.
  final String? semanticLabel;

  /// Convenience: a logo with the localised "Logo" label.
  static Widget labelled(BuildContext context, {double size = 72}) =>
      NovaLogoMark(size: size, semanticLabel: context.l10n.authLogoSemantics);

  @override
  Widget build(BuildContext context) {
    final mark = DecoratedBox(
      decoration: BoxDecoration(
        gradient: context.nova.brandGradient,
        borderRadius: BorderRadius.circular(size * 0.3),
        boxShadow: [
          BoxShadow(
            color: context.colors.primary.withValues(alpha: 0.30),
            blurRadius: size * 0.3,
            offset: Offset(0, size * 0.1),
          ),
        ],
      ),
      child: SizedBox.square(
        dimension: size,
        child: Icon(
          Icons.play_arrow_rounded,
          color: Colors.white,
          size: size * 0.62,
        ),
      ),
    );
    if (semanticLabel == null) return ExcludeSemantics(child: mark);
    return Semantics(
      label: semanticLabel,
      image: true,
      excludeSemantics: true,
      child: mark,
    );
  }
}
