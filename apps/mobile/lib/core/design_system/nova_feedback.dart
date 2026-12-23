import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/nova_button.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/failure_messages.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Flavour of a [NovaSnack].
enum NovaSnackKind {
  /// Neutral information.
  info,

  /// Something succeeded.
  success,

  /// Something failed.
  error,
}

/// Snackbar helpers. They always target the nearest `ScaffoldMessenger`,
/// replace a visible snackbar (no stacking) and announce to screen readers.
abstract final class NovaSnack {
  /// Shows [message].
  static void show(
    BuildContext context,
    String message, {
    NovaSnackKind kind = NovaSnackKind.info,
    String? actionLabel,
    VoidCallback? onAction,
  }) {
    final messenger = ScaffoldMessenger.of(context);
    final scheme = Theme.of(context).colorScheme;
    final nova = context.nova;
    final (icon, background, foreground) = switch (kind) {
      NovaSnackKind.info => (
        Icons.info_outline_rounded,
        scheme.inverseSurface,
        scheme.onInverseSurface,
      ),
      NovaSnackKind.success => (
        Icons.check_circle_outline_rounded,
        nova.success,
        nova.onSuccess,
      ),
      NovaSnackKind.error => (
        Icons.error_outline_rounded,
        scheme.error,
        scheme.onError,
      ),
    };
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          backgroundColor: background,
          content: Row(
            children: [
              Icon(icon, color: foreground, size: 20),
              const SizedBox(width: NovaSpacing.md),
              Expanded(
                child: Text(message, style: TextStyle(color: foreground)),
              ),
            ],
          ),
          action: actionLabel == null || onAction == null
              ? null
              : SnackBarAction(
                  label: actionLabel,
                  textColor: foreground,
                  onPressed: onAction,
                ),
        ),
      );
  }

  /// Shows [message] as a success toast.
  static void success(BuildContext context, String message) =>
      show(context, message, kind: NovaSnackKind.success);

  /// Shows the localised message of [failure] as an error toast.
  static void failure(
    BuildContext context,
    AppFailure failure, {
    VoidCallback? onRetry,
  }) => show(
    context,
    failure.localizedMessage(context.l10n),
    kind: NovaSnackKind.error,
    actionLabel: onRetry == null ? null : context.l10n.commonRetry,
    onAction: onRetry,
  );
}

/// Shows a themed dialog. [builder] returns the dialog content (typically an
/// `AlertDialog`).
Future<T?> showNovaDialog<T>({
  required BuildContext context,
  required WidgetBuilder builder,
  bool barrierDismissible = true,
}) => showDialog<T>(
  context: context,
  barrierDismissible: barrierDismissible,
  builder: builder,
);

/// Confirmation dialog; resolves to `true` only when the user confirms.
///
/// Set [destructive] for irreversible actions (confirm button turns red).
Future<bool> showNovaConfirmDialog({
  required BuildContext context,
  required String title,
  required String message,
  required String confirmLabel,
  String? cancelLabel,
  bool destructive = false,
}) async {
  final confirmed = await showNovaDialog<bool>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      title: Text(title),
      content: Text(message),
      actionsOverflowDirection: VerticalDirection.down,
      actions: [
        NovaButton(
          label: cancelLabel ?? dialogContext.l10n.commonCancel,
          variant: NovaButtonVariant.ghost,
          size: NovaButtonSize.small,
          expand: false,
          onPressed: () => Navigator.of(dialogContext).pop(false),
        ),
        NovaButton(
          label: confirmLabel,
          variant: destructive
              ? NovaButtonVariant.destructive
              : NovaButtonVariant.primary,
          size: NovaButtonSize.small,
          expand: false,
          onPressed: () => Navigator.of(dialogContext).pop(true),
        ),
      ],
    ),
  );
  return confirmed ?? false;
}

/// Informational dialog with one acknowledge button.
Future<void> showNovaMessageDialog({
  required BuildContext context,
  required String title,
  required String message,
  String? buttonLabel,
}) => showNovaDialog<void>(
  context: context,
  builder: (dialogContext) => AlertDialog(
    title: Text(title),
    content: Text(message),
    actions: [
      NovaButton(
        label: buttonLabel ?? dialogContext.l10n.commonOk,
        size: NovaButtonSize.small,
        expand: false,
        onPressed: () => Navigator.of(dialogContext).pop(),
      ),
    ],
  ),
);

/// Shows a modal bottom sheet using the app's sheet style (drag handle,
/// rounded top, scroll-controlled so it can grow with the keyboard).
Future<T?> showNovaBottomSheet<T>({
  required BuildContext context,
  required WidgetBuilder builder,
  bool isDismissible = true,
}) => showModalBottomSheet<T>(
  context: context,
  isScrollControlled: true,
  isDismissible: isDismissible,
  useSafeArea: true,
  sheetAnimationStyle: NovaMotion.sheet,
  builder: (sheetContext) => Padding(
    padding: EdgeInsets.only(
      bottom: MediaQuery.viewInsetsOf(sheetContext).bottom,
    ),
    child: builder(sheetContext),
  ),
);
