import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/security/domain/security_models.dart';
import 'package:nova_app/features/security/presentation/security_providers.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';

/// Two-step verification overview: on/off, recovery codes left, and the
/// entry points to enrol, regenerate recovery codes or turn it off.
class MfaSettingsScreen extends ConsumerWidget {
  /// Creates the screen.
  const MfaSettingsScreen({super.key});

  Future<void> _open(BuildContext context, WidgetRef ref, String route) async {
    await context.push<void>(route);
    if (!context.mounted) return;
    ref.invalidate(mfaStatusProvider);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final status = ref.watch(mfaStatusProvider);
    return Scaffold(
      appBar: AppBar(title: Text(l10n.securityMfaTitle)),
      body: SafeArea(
        child: MaxContentWidth(
          maxWidth: NovaSizes.maxFormWidth,
          child: AsyncValueView<MfaStatus>(
            value: status,
            onRetry: () => ref.invalidate(mfaStatusProvider),
            data: (data) {
              final enabled = data.enabled;
              return ListView(
                padding: NovaSpacing.page,
                children: [
                  Text(l10n.mfaIntro, style: context.text.bodyMedium),
                  const SizedBox(height: NovaSpacing.lg),
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: Icon(
                      enabled
                          ? Icons.verified_user_rounded
                          : Icons.shield_outlined,
                      color: enabled ? context.nova.success : null,
                    ),
                    title: Text(enabled ? l10n.mfaStatusOn : l10n.mfaStatusOff),
                    subtitle: enabled
                        ? Text(
                            l10n.mfaRecoveryRemaining(
                              data.recoveryCodesRemaining,
                            ),
                          )
                        : null,
                  ),
                  const SizedBox(height: NovaSpacing.lg),
                  if (!enabled)
                    NovaButton(
                      label: l10n.mfaTurnOn,
                      icon: Icons.lock_outline_rounded,
                      onPressed: () => _open(context, ref, AppRoutes.mfaSetup),
                    )
                  else ...[
                    NovaButton(
                      label: l10n.mfaNewRecoveryCodes,
                      variant: NovaButtonVariant.secondary,
                      icon: Icons.password_rounded,
                      onPressed: () =>
                          _open(context, ref, AppRoutes.mfaRecoveryCodes),
                    ),
                    const SizedBox(height: NovaSpacing.sm),
                    NovaButton(
                      label: l10n.mfaTurnOff,
                      variant: NovaButtonVariant.destructive,
                      onPressed: () =>
                          _open(context, ref, AppRoutes.mfaDisable),
                    ),
                  ],
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}
