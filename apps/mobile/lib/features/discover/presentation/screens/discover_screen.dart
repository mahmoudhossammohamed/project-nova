import 'package:flutter/material.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';

/// Entry point of the **Discover** tab (search, trending, categories).
///
/// Built in a later wave; shows an honest empty state until then.
class DiscoverScreen extends StatelessWidget {
  /// Creates the screen.
  const DiscoverScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(l10n.bottomBarDiscover)),
      body: SafeArea(
        child: EmptyState(
          icon: Icons.explore_outlined,
          title: l10n.discoverEmptyTitle,
          message: l10n.discoverEmptyBody,
        ),
      ),
    );
  }
}
