import 'package:flutter/material.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';

/// Entry point of the **Home** tab (video feed).
///
/// The feed is built in a later wave. Until then the tab shows an honest empty
/// state; replace the body with the feed's `PagedListView`/pager and keep the
/// route (`AppRoutes.home`) and the tab wiring in `lib/app/router`.
class HomeScreen extends StatelessWidget {
  /// Creates the screen.
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(l10n.bottomBarHome)),
      body: SafeArea(
        child: EmptyState(
          icon: Icons.play_circle_outline_rounded,
          title: l10n.homeEmptyTitle,
          message: l10n.homeEmptyBody,
        ),
      ),
    );
  }
}
