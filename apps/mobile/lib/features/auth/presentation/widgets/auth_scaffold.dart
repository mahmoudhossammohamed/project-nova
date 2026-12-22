import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Shared layout of the authentication screens: offline banner, optional back
/// button, brand logo, title/subtitle and a scrollable, width-limited form
/// column that stays centred on tablets and scrolls above the keyboard.
class AuthScaffold extends StatelessWidget {
  /// Creates the scaffold around [child] (usually a `Form`).
  const AuthScaffold({
    required this.child,
    required this.title,
    super.key,
    this.subtitle,
    this.showBack = false,
    this.showLogo = true,
    this.footer,
  });

  /// Screen headline (also the semantic header).
  final String title;

  /// Supporting sentence under the title.
  final String? subtitle;

  /// Main content.
  final Widget child;

  /// Content under the form (e.g. "Don't have an account?").
  final Widget? footer;

  /// Shows a back button (for pushed screens).
  final bool showBack;

  /// Shows the brand mark above the title.
  final bool showLogo;

  @override
  Widget build(BuildContext context) {
    final text = context.text;
    return Material(
      color: context.colors.surface,
      child: OfflineBannerScope(
        child: Scaffold(
          appBar: showBack
              ? AppBar(
                  leading: BackButton(
                    onPressed: () => Navigator.of(context).maybePop(),
                  ),
                )
              : null,
          body: SafeArea(
            child: LayoutBuilder(
              builder: (context, constraints) => SingleChildScrollView(
                keyboardDismissBehavior:
                    ScrollViewKeyboardDismissBehavior.onDrag,
                padding: NovaSpacing.page.add(
                  const EdgeInsetsDirectional.symmetric(
                    vertical: NovaSpacing.xxl,
                  ),
                ),
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    minHeight: constraints.maxHeight - NovaSpacing.xxl * 2,
                  ),
                  child: Center(
                    child: MaxContentWidth(
                      maxWidth: NovaSizes.maxFormWidth,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (showLogo)
                            Align(
                              alignment: AlignmentDirectional.centerStart,
                              child: NovaLogoMark(size: showBack ? 48 : 64),
                            ),
                          if (showLogo) const SizedBox(height: NovaSpacing.xl),
                          Semantics(
                            header: true,
                            child: Text(title, style: text.headlineMedium),
                          ),
                          if (subtitle != null) ...[
                            const SizedBox(height: NovaSpacing.sm),
                            Text(
                              subtitle!,
                              style: text.bodyLarge?.copyWith(
                                color: context.colors.onSurfaceVariant,
                              ),
                            ),
                          ],
                          const SizedBox(height: NovaSpacing.xxl),
                          child,
                          if (footer != null) ...[
                            const SizedBox(height: NovaSpacing.xl),
                            footer!,
                          ],
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// A single line with a question and a text-button, e.g.
/// "No account yet? **Create one**". Centres and wraps for long translations.
class AuthSwitchPrompt extends StatelessWidget {
  /// Creates the prompt.
  const AuthSwitchPrompt({
    required this.prompt,
    required this.actionLabel,
    required this.onAction,
    super.key,
  });

  /// Static question text.
  final String prompt;

  /// Button text.
  final String actionLabel;

  /// Button handler.
  final VoidCallback onAction;

  @override
  Widget build(BuildContext context) => Wrap(
    alignment: WrapAlignment.center,
    crossAxisAlignment: WrapCrossAlignment.center,
    children: [
      Text(
        prompt,
        style: context.text.bodyMedium?.copyWith(
          color: context.colors.onSurfaceVariant,
        ),
      ),
      TextButton(onPressed: onAction, child: Text(actionLabel)),
    ],
  );
}
