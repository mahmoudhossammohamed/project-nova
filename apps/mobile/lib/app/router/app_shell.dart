import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/features/auth/presentation/widgets/account_status_banner.dart';
import 'package:nova_app/features/inbox/inbox_providers.dart';
import 'package:nova_app/features/push/push_lifecycle.dart';
import 'package:nova_app/features/settings/settings_sync.dart';

/// Maps the bottom bar's five destinations to the shell's four branches.
///
/// **Create is not a tab.** It opens `/create` as a full-screen route above
/// the shell, so closing it returns to whichever tab was active. The branch
/// order is therefore Home, Discover, Inbox, Profile.
abstract final class ShellBranches {
  /// Branch index for [destination]; `null` for the Create action.
  static int? indexOf(NovaDestination destination) => switch (destination) {
    NovaDestination.home => 0,
    NovaDestination.discover => 1,
    NovaDestination.create => null,
    NovaDestination.inbox => 2,
    NovaDestination.profile => 3,
  };

  /// The bar destination highlighted for branch [index].
  static NovaDestination destinationAt(int index) => switch (index) {
    0 => NovaDestination.home,
    1 => NovaDestination.discover,
    2 => NovaDestination.inbox,
    _ => NovaDestination.profile,
  };
}

/// Frame around the tab branches: offline banner on top, [NovaBottomBar] at
/// the bottom. Branch navigators are kept alive by
/// `StatefulShellRoute.indexedStack`, so each tab keeps its stack and scroll
/// position.
///
/// Android back on any tab other than Home first returns to Home, then
/// leaves the app.
class AppShell extends ConsumerWidget {
  /// Creates the shell for [navigationShell].
  const AppShell({required this.navigationShell, super.key});

  /// Router-provided controller of the branch stack.
  final StatefulNavigationShell navigationShell;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Realtime connection and push registration follow the session.
    ref
      ..watch(realtimeLifecycleProvider)
      ..watch(pushLifecycleProvider)
      ..watch(settingsSyncProvider);
    final currentIndex = navigationShell.currentIndex;

    return PopScope(
      canPop: currentIndex == 0,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) navigationShell.goBranch(0);
      },
      child: Scaffold(
        body: AccountStatusScope(
          child: OfflineBannerScope(child: navigationShell),
        ),
        bottomNavigationBar: NovaBottomBar(
          selected: ShellBranches.destinationAt(currentIndex),
          inboxBadgeCount: ref.watch(unreadInboxCountProvider),
          onDestinationSelected: (destination) {
            final branch = ShellBranches.indexOf(destination);
            if (branch == null) {
              context.push(AppRoutes.create);
              return;
            }
            // Re-selecting the active tab pops it back to its root.
            navigationShell.goBranch(
              branch,
              initialLocation: branch == currentIndex,
            );
          },
        ),
      ),
    );
  }
}
