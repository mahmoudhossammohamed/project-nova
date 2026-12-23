import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/nova_press_scale.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Visual weight of a [NovaButton].
enum NovaButtonVariant {
  /// Filled brand colour – the single most important action on a screen.
  primary,

  /// Tonal fill – an alternative action.
  secondary,

  /// Text only – low emphasis (cancel, skip).
  ghost,

  /// Filled error colour – irreversible actions (delete).
  destructive,
}

/// Height class of a [NovaButton].
enum NovaButtonSize {
  /// 52 dp, the default.
  large,

  /// 40 dp, for dense layouts (follow buttons, dialogs).
  small,
}

/// The app's button.
///
/// * [isLoading] shows a spinner, keeps the label's width (no layout jump)
///   and ignores taps while announcing "Loading…" to screen readers.
/// * `onPressed == null` renders the disabled style.
/// * [expand] (default) fills the available width.
///
/// ```dart
/// NovaButton(
///   label: context.l10n.loginSubmit,
///   isLoading: state.isSubmitting,
///   onPressed: _submit,
/// )
/// ```
class NovaButton extends StatelessWidget {
  /// Creates a button.
  const NovaButton({
    required this.label,
    required this.onPressed,
    super.key,
    this.variant = NovaButtonVariant.primary,
    this.size = NovaButtonSize.large,
    this.icon,
    this.isLoading = false,
    this.expand = true,
  });

  /// Visible label (also the accessibility label).
  final String label;

  /// Tap handler; `null` disables the button.
  final VoidCallback? onPressed;

  /// Emphasis level.
  final NovaButtonVariant variant;

  /// Height class.
  final NovaButtonSize size;

  /// Optional leading icon (placed at the reading-start side, so it flips in
  /// RTL).
  final IconData? icon;

  /// Shows a progress indicator and ignores taps.
  final bool isLoading;

  /// Fill the available width.
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final height = size == NovaButtonSize.large
        ? NovaSizes.buttonHeight
        : NovaSizes.buttonHeightSmall;
    final enabled = onPressed != null;
    // Loading keeps the enabled look but swallows taps.
    final VoidCallback? handler = enabled
        ? (isLoading ? () {} : onPressed)
        : null;

    final foreground = switch (variant) {
      NovaButtonVariant.primary => scheme.onPrimary,
      NovaButtonVariant.secondary => scheme.onSecondaryContainer,
      NovaButtonVariant.ghost => scheme.primary,
      NovaButtonVariant.destructive => scheme.onError,
    };

    final content = Stack(
      alignment: Alignment.center,
      children: [
        Opacity(
          opacity: isLoading ? 0 : 1,
          alwaysIncludeSemantics: true,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (icon != null) ...[
                Icon(icon, size: 20),
                const SizedBox(width: NovaSpacing.sm),
              ],
              Flexible(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ),
        if (isLoading)
          SizedBox.square(
            dimension: 20,
            child: CircularProgressIndicator(
              strokeWidth: 2.5,
              color: enabled ? foreground : null,
            ),
          ),
      ],
    );

    final style = ButtonStyle(
      minimumSize: WidgetStatePropertyAll(Size(64, height)),
      padding: const WidgetStatePropertyAll(
        EdgeInsetsDirectional.symmetric(horizontal: NovaSpacing.xl),
      ),
    );

    final Widget button = switch (variant) {
      NovaButtonVariant.primary => FilledButton(
        onPressed: handler,
        style: style,
        child: content,
      ),
      NovaButtonVariant.secondary => FilledButton.tonal(
        onPressed: handler,
        style: style,
        child: content,
      ),
      NovaButtonVariant.ghost => TextButton(
        onPressed: handler,
        style: style,
        child: content,
      ),
      NovaButtonVariant.destructive => FilledButton(
        onPressed: handler,
        style: style.copyWith(
          backgroundColor: WidgetStatePropertyAll(
            enabled ? scheme.error : null,
          ),
          foregroundColor: WidgetStatePropertyAll(
            enabled ? scheme.onError : null,
          ),
        ),
        child: content,
      ),
    };

    final pressable = NovaPressScale(
      enabled: enabled && !isLoading,
      child: button,
    );
    return Semantics(
      value: isLoading ? context.l10n.commonLoading : null,
      child: expand
          ? SizedBox(width: double.infinity, child: pressable)
          : pressable,
    );
  }
}
