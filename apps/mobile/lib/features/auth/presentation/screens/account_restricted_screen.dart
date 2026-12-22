import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/auth/presentation/widgets/auth_scaffold.dart';
import 'package:nova_app/shared/models/me_view.dart';

/// Only screen (besides delete-account) a `SUSPENDED`/`BANNED` account can
/// reach: the API answers every other call with `403 ACCOUNT_SUSPENDED` /
/// `ACCOUNT_BANNED` (contract §1). Offers a status re-check, account deletion
/// and sign-out.
class AccountRestrictedScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const AccountRestrictedScreen({super.key});

  @override
  ConsumerState<AccountRestrictedScreen> createState() =>
      _AccountRestrictedScreenState();
}

class _AccountRestrictedScreenState
    extends ConsumerState<AccountRestrictedScreen> {
  bool _checking = false;
  AppFailure? _failure;

  Future<void> _recheck() async {
    setState(() {
      _checking = true;
      _failure = null;
    });
    try {
      await ref.read(authControllerProvider.notifier).refreshMe();
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _failure = failure);
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  Future<void> _logout() async {
    final l10n = context.l10n;
    final confirmed = await showNovaConfirmDialog(
      context: context,
      title: l10n.logoutConfirmTitle,
      message: l10n.logoutConfirmBody,
      confirmLabel: l10n.settingsLogout,
    );
    if (confirmed) {
      await ref.read(authControllerProvider.notifier).logout();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final user = ref.watch(currentUserProvider);
    final banned = user?.status == UserStatus.banned;

    return AuthScaffold(
      title: banned
          ? l10n.restrictedBannedTitle
          : l10n.restrictedSuspendedTitle,
      subtitle: l10n.restrictedBody,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_failure != null) ...[
            NovaBanner.failure(context, _failure!),
            const SizedBox(height: NovaSpacing.lg),
          ],
          NovaButton(
            label: l10n.restrictedRefresh,
            icon: Icons.refresh_rounded,
            isLoading: _checking,
            onPressed: _recheck,
          ),
          const SizedBox(height: NovaSpacing.sm),
          NovaButton(
            label: l10n.settingsDeleteAccount,
            variant: NovaButtonVariant.destructive,
            onPressed: _checking
                ? null
                : () => context.push(AppRoutes.deleteAccount),
          ),
          const SizedBox(height: NovaSpacing.sm),
          NovaButton(
            label: l10n.settingsLogout,
            variant: NovaButtonVariant.ghost,
            onPressed: _checking ? null : _logout,
          ),
        ],
      ),
    );
  }
}
