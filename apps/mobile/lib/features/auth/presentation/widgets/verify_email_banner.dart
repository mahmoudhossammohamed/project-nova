import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/runtime_config/runtime_config_providers.dart';

/// Gentle reminder shown on Profile/Settings while the signed-in user's email
/// is unverified (and the server has verification enabled). Renders nothing
/// otherwise, so it can be dropped into any list.
class VerifyEmailBanner extends ConsumerWidget {
  /// Creates the banner.
  const VerifyEmailBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(currentUserProvider);
    final enabled = ref.watch(featureFlagsProvider).verification;
    if (user == null || user.emailVerified || !enabled) {
      return const SizedBox.shrink();
    }
    final l10n = context.l10n;
    return NovaBanner(
      kind: NovaBannerKind.warning,
      message: l10n.verifyBannerText,
      actionLabel: l10n.verifyBannerAction,
      onAction: () => context.push(AppRoutes.verifyEmail),
    );
  }
}
