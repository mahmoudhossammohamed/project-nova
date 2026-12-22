import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';

/// Stacks a non-blocking status banner above [child] while the signed-in
/// account is in staff-imposed read-only mode (`RESTRICTED`).
///
/// The user can keep browsing; the banner explains why writes are refused and
/// shows the reason the API reported with the last rejected write, if any.
/// While the banner is shown the top safe-area inset is removed from [child]
/// (the banner consumed it). The tree shape is identical whether or not the
/// banner is visible, so the navigation state below is never recreated.
class AccountStatusScope extends ConsumerWidget {
  /// Creates the scope.
  const AccountStatusScope({required this.child, super.key});

  /// Page content (the app shell).
  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final restricted = ref.watch(
      currentUserProvider.select((user) => user?.isReadOnlyRestricted ?? false),
    );
    final reason = ref.watch(restrictionReasonProvider);
    final l10n = context.l10n;

    return Column(
      children: [
        if (restricted)
          Material(
            color: Theme.of(context).colorScheme.surface,
            child: SafeArea(
              bottom: false,
              child: Padding(
                padding: const EdgeInsets.all(NovaSpacing.sm),
                child: NovaBanner(
                  key: const ValueKey('account-restricted-banner'),
                  kind: NovaBannerKind.warning,
                  message: reason == null
                      ? l10n.accountRestrictedBanner
                      : l10n.accountRestrictedBannerReason(reason),
                ),
              ),
            ),
          )
        else
          const SizedBox.shrink(),
        Expanded(
          child: MediaQuery.removePadding(
            context: context,
            removeTop: restricted,
            child: child,
          ),
        ),
      ],
    );
  }
}
