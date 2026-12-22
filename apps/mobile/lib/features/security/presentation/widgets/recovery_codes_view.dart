import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Shows freshly issued recovery codes **once**: the list, a "copy all"
/// button and a "Done" button that stays disabled until the user confirms
/// they stored the codes.
///
/// The codes live only in this widget's constructor argument (they are never
/// put into a provider, route argument, log line or analytics event).
class RecoveryCodesView extends StatefulWidget {
  /// Creates the view.
  const RecoveryCodesView({
    required this.codes,
    required this.onDone,
    super.key,
  });

  /// The single-use recovery codes.
  final List<String> codes;

  /// Called when the user confirmed they saved the codes and tapped "Done".
  final VoidCallback onDone;

  @override
  State<RecoveryCodesView> createState() => _RecoveryCodesViewState();
}

class _RecoveryCodesViewState extends State<RecoveryCodesView> {
  bool _saved = false;

  Future<void> _copy() async {
    await Clipboard.setData(ClipboardData(text: widget.codes.join('\n')));
    if (mounted) NovaSnack.success(context, context.l10n.mfaCodesCopied);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(l10n.mfaRecoveryTitle, style: context.text.titleLarge),
        const SizedBox(height: NovaSpacing.sm),
        Text(l10n.mfaRecoveryBody, style: context.text.bodyMedium),
        const SizedBox(height: NovaSpacing.lg),
        // Codes are Latin/numeric tokens: keep them left-to-right in RTL.
        Directionality(
          textDirection: TextDirection.ltr,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: context.colors.surfaceContainerHighest,
              borderRadius: NovaRadii.mdAll,
            ),
            child: Padding(
              padding: const EdgeInsets.all(NovaSpacing.lg),
              child: Wrap(
                spacing: NovaSpacing.xl,
                runSpacing: NovaSpacing.sm,
                children: [
                  for (final code in widget.codes)
                    SelectableText(
                      code,
                      key: ValueKey('recovery-code-$code'),
                      style: context.text.titleMedium?.copyWith(
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
        const SizedBox(height: NovaSpacing.md),
        NovaButton(
          label: l10n.mfaCopyCodes,
          icon: Icons.copy_rounded,
          variant: NovaButtonVariant.secondary,
          onPressed: _copy,
        ),
        CheckboxListTile(
          key: const ValueKey('recovery-codes-saved'),
          contentPadding: EdgeInsets.zero,
          controlAffinity: ListTileControlAffinity.leading,
          value: _saved,
          onChanged: (value) => setState(() => _saved = value ?? false),
          title: Text(l10n.mfaRecoverySaved),
        ),
        const SizedBox(height: NovaSpacing.sm),
        NovaButton(
          label: l10n.commonDone,
          onPressed: _saved ? widget.onDone : null,
        ),
      ],
    );
  }
}
