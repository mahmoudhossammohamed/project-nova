import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/nova_button.dart';
import 'package:nova_app/core/design_system/responsive.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/failure_messages.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Centred illustration-less placeholder for "nothing here" screens.
///
/// Be honest in copy: say what will appear and why it is empty now – never
/// fake content.
///
/// ```dart
/// EmptyState(
///   icon: Icons.chat_bubble_outline_rounded,
///   title: l10n.inboxEmptyTitle,
///   message: l10n.inboxEmptyBody,
/// )
/// ```
class EmptyState extends StatelessWidget {
  /// Creates the empty state.
  const EmptyState({
    required this.icon,
    required this.title,
    super.key,
    this.message,
    this.actionLabel,
    this.onAction,
  });

  /// Large tonal icon.
  final IconData icon;

  /// Headline.
  final String title;

  /// Explanatory sentence(s).
  final String? message;

  /// Optional call-to-action label (requires [onAction]).
  final String? actionLabel;

  /// Call-to-action handler.
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) => _StateLayout(
    icon: icon,
    title: title,
    message: message,
    iconColor: context.colors.primary,
    action: actionLabel != null && onAction != null
        ? NovaButton(
            label: actionLabel!,
            onPressed: onAction,
            variant: NovaButtonVariant.secondary,
            expand: false,
          )
        : null,
  );
}

/// Failure placeholder with a retry action; message comes from the typed
/// [AppFailure] (localised), so every screen reports errors consistently.
///
/// ```dart
/// ErrorState(failure: state.error!, onRetry: notifier.retry)
/// ```
class ErrorState extends StatelessWidget {
  /// Creates the error state.
  const ErrorState({
    required this.failure,
    super.key,
    this.onRetry,
    this.title,
  });

  /// What went wrong.
  final AppFailure failure;

  /// Retry handler; hides the button when `null`.
  final VoidCallback? onRetry;

  /// Overrides the default "Something went wrong" headline.
  final String? title;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final offline = failure is OfflineFailure || failure is TimeoutFailure;
    final requestId = failure.requestId;
    return _StateLayout(
      icon: offline ? Icons.wifi_off_rounded : Icons.error_outline_rounded,
      iconColor: context.colors.error,
      title: title ?? l10n.errorStateTitle,
      message: failure.localizedMessage(l10n),
      footnote: requestId != null && failure is! OfflineFailure
          ? l10n.failureReference(requestId)
          : null,
      action: onRetry == null
          ? null
          : NovaButton(
              label: l10n.commonRetry,
              onPressed: onRetry,
              icon: Icons.refresh_rounded,
              expand: false,
            ),
    );
  }
}

class _StateLayout extends StatelessWidget {
  const _StateLayout({
    required this.icon,
    required this.iconColor,
    required this.title,
    this.message,
    this.footnote,
    this.action,
  });

  final IconData icon;
  final Color iconColor;
  final String title;
  final String? message;
  final String? footnote;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final text = context.text;
    final scheme = context.colors;
    return LayoutBuilder(
      builder: (context, constraints) => SingleChildScrollView(
        // Keeps pull-to-refresh working on top of the placeholder.
        physics: const AlwaysScrollableScrollPhysics(),
        child: ConstrainedBox(
          constraints: BoxConstraints(
            minHeight: constraints.hasBoundedHeight ? constraints.maxHeight : 0,
          ),
          child: Center(
            child: MaxContentWidth(
              maxWidth: NovaSizes.maxFormWidth,
              alignment: AlignmentDirectional.center,
              child: Padding(
                padding: const EdgeInsets.all(NovaSpacing.xxl),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    DecoratedBox(
                      decoration: BoxDecoration(
                        color: scheme.surfaceContainerHigh,
                        shape: BoxShape.circle,
                      ),
                      child: Padding(
                        padding: const EdgeInsets.all(NovaSpacing.xl),
                        child: Icon(icon, size: 36, color: iconColor),
                      ),
                    ),
                    const SizedBox(height: NovaSpacing.xl),
                    Semantics(
                      header: true,
                      child: Text(
                        title,
                        textAlign: TextAlign.center,
                        style: text.titleLarge,
                      ),
                    ),
                    if (message != null) ...[
                      const SizedBox(height: NovaSpacing.sm),
                      Text(
                        message!,
                        textAlign: TextAlign.center,
                        style: text.bodyMedium?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                    if (footnote != null) ...[
                      const SizedBox(height: NovaSpacing.sm),
                      SelectableText(
                        footnote!,
                        textAlign: TextAlign.center,
                        style: text.bodySmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                    ],
                    if (action != null) ...[
                      const SizedBox(height: NovaSpacing.xl),
                      action!,
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
