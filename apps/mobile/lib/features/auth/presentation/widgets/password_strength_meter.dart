import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/validators.dart';

/// Four-segment strength bar with a text label ("Password strength: Good").
///
/// The label always accompanies the colour, so the meaning never relies on
/// colour alone. Hidden while the password is empty. The estimate is a hint
/// only; the server enforces the real policy.
class PasswordStrengthMeter extends StatelessWidget {
  /// Creates the meter for [password].
  const PasswordStrengthMeter({required this.password, super.key});

  /// Current input.
  final String password;

  @override
  Widget build(BuildContext context) {
    final strength = evaluatePasswordStrength(password);
    if (strength == PasswordStrength.empty) return const SizedBox.shrink();

    final l10n = context.l10n;
    final scheme = context.colors;
    final nova = context.nova;
    final (filled, color, level) = switch (strength) {
      PasswordStrength.weak => (1, scheme.error, l10n.passwordStrengthWeak),
      PasswordStrength.fair => (2, nova.warning, l10n.passwordStrengthFair),
      PasswordStrength.good => (3, scheme.primary, l10n.passwordStrengthGood),
      PasswordStrength.strong => (4, nova.success, l10n.passwordStrengthStrong),
      PasswordStrength.empty => (0, scheme.outlineVariant, ''),
    };
    final label = l10n.passwordStrengthLabel(level);

    return Semantics(
      liveRegion: true,
      label: label,
      excludeSemantics: true,
      child: Padding(
        padding: const EdgeInsets.only(top: NovaSpacing.sm),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                for (var i = 0; i < 4; i++) ...[
                  if (i > 0) const SizedBox(width: NovaSpacing.xs),
                  Expanded(
                    child: AnimatedContainer(
                      duration: NovaMotion.normal,
                      height: 4,
                      decoration: BoxDecoration(
                        color: i < filled ? color : scheme.outlineVariant,
                        borderRadius: BorderRadius.circular(NovaRadii.full),
                      ),
                    ),
                  ),
                ],
              ],
            ),
            const SizedBox(height: NovaSpacing.xs),
            Text(
              label,
              style: context.text.bodySmall?.copyWith(
                color: scheme.onSurfaceVariant,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
