import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// A pill used for filters/categories. Selectable when [onSelected] is set
/// (renders a `FilterChip` with a ≥ 48 dp tap target), otherwise a static
/// label.
class NovaChip extends StatelessWidget {
  /// Creates a chip.
  const NovaChip({
    required this.label,
    super.key,
    this.icon,
    this.selected = false,
    this.onSelected,
  });

  /// Text.
  final String label;

  /// Optional leading icon.
  final IconData? icon;

  /// Selected (filled) state; only meaningful with [onSelected].
  final bool selected;

  /// Makes the chip selectable.
  final ValueChanged<bool>? onSelected;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final avatar = icon == null ? null : Icon(icon, size: 18);
    if (onSelected == null) {
      return Chip(
        label: Text(label),
        avatar: avatar,
        backgroundColor: scheme.surfaceContainerHigh,
      );
    }
    return FilterChip(
      label: Text(label),
      avatar: avatar,
      selected: selected,
      onSelected: onSelected,
      showCheckmark: false,
      selectedColor: scheme.primaryContainer,
      labelStyle: Theme.of(context).textTheme.labelLarge?.copyWith(
        color: selected ? scheme.onPrimaryContainer : scheme.onSurface,
      ),
    );
  }
}

/// A compact, static label such as `#flutter` or a category (not a control
/// unless [onTap] is given).
class NovaTag extends StatelessWidget {
  /// Creates a tag.
  const NovaTag({required this.label, super.key, this.onTap});

  /// Tag text (include the leading `#` yourself when wanted).
  final String label;

  /// Optional tap handler (adds button semantics and a ripple).
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = context.colors;
    final tag = Material(
      color: scheme.secondaryContainer,
      borderRadius: BorderRadius.circular(NovaRadii.full),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsetsDirectional.symmetric(
            horizontal: NovaSpacing.md,
            vertical: NovaSpacing.xs,
          ),
          child: Text(
            label,
            style: context.text.labelMedium?.copyWith(
              color: scheme.onSecondaryContainer,
            ),
          ),
        ),
      ),
    );
    return onTap == null ? tag : Semantics(button: true, child: tag);
  }
}
