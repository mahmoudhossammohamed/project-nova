import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/failure_messages.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Tone of a [NovaBanner].
enum NovaBannerKind {
  /// Neutral information.
  info,

  /// Positive confirmation.
  success,

  /// Needs attention but is not an error.
  warning,

  /// Something failed.
  error,
}

/// Inline message box for forms and screens (as opposed to the transient
/// `NovaSnack`). Announced to screen readers when it appears
/// (`liveRegion`).
///
/// ```dart
/// NovaBanner.failure(context, failure)             // localised AppFailure
/// NovaBanner(kind: NovaBannerKind.info, message: l10n.verifyBannerText,
///            actionLabel: l10n.verifyBannerAction, onAction: openVerify)
/// ```
class NovaBanner extends StatelessWidget {
  /// Creates a banner.
  const NovaBanner({
    required this.message,
    super.key,
    this.kind = NovaBannerKind.info,
    this.actionLabel,
    this.onAction,
    this.icon,
  });

  /// Creates an error banner from [failure] using its localised message.
  factory NovaBanner.failure(
    BuildContext context,
    AppFailure failure, {
    Key? key,
    VoidCallback? onRetry,
  }) => NovaBanner(
    key: key,
    kind: NovaBannerKind.error,
    message: failure.localizedMessage(context.l10n),
    actionLabel: onRetry == null ? null : context.l10n.commonRetry,
    onAction: onRetry,
  );

  /// Text.
  final String message;

  /// Tone.
  final NovaBannerKind kind;

  /// Optional text button.
  final String? actionLabel;

  /// Handler of the text button.
  final VoidCallback? onAction;

  /// Overrides the tone's default icon.
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final scheme = context.colors;
    final nova = context.nova;
    final (background, foreground, defaultIcon) = switch (kind) {
      NovaBannerKind.info => (
        scheme.secondaryContainer,
        scheme.onSecondaryContainer,
        Icons.info_outline_rounded,
      ),
      NovaBannerKind.success => (
        nova.success,
        nova.onSuccess,
        Icons.check_circle_outline_rounded,
      ),
      NovaBannerKind.warning => (
        nova.warning,
        nova.onWarning,
        Icons.warning_amber_rounded,
      ),
      NovaBannerKind.error => (
        scheme.errorContainer,
        scheme.onErrorContainer,
        Icons.error_outline_rounded,
      ),
    };

    return Semantics(
      liveRegion: true,
      container: true,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: background,
          borderRadius: NovaRadii.mdAll,
        ),
        child: Padding(
          padding: const EdgeInsets.all(NovaSpacing.md),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Icon(icon ?? defaultIcon, size: 20, color: foreground),
              ),
              const SizedBox(width: NovaSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      message,
                      style: context.text.bodyMedium?.copyWith(
                        color: foreground,
                      ),
                    ),
                    if (actionLabel != null && onAction != null)
                      Align(
                        alignment: AlignmentDirectional.centerStart,
                        child: TextButton(
                          onPressed: onAction,
                          style: TextButton.styleFrom(
                            foregroundColor: foreground,
                            textStyle: context.text.labelLarge?.copyWith(
                              fontWeight: FontWeight.w700,
                              decoration: TextDecoration.underline,
                              decorationColor: foreground,
                            ),
                            minimumSize: const Size(
                              NovaSizes.minTapTarget,
                              NovaSizes.minTapTarget,
                            ),
                            padding: EdgeInsets.zero,
                          ),
                          child: Text(actionLabel!),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
