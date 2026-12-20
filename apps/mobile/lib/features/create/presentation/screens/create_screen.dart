import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';

/// Full-screen **Create** flow, opened by the bottom bar's centre action as a
/// modal route above the tabs (so closing returns to the previous tab).
///
/// Recording/uploading is built in a later wave; shows an honest empty state
/// until then.
class CreateScreen extends StatelessWidget {
  /// Creates the screen.
  const CreateScreen({super.key});

  void _close(BuildContext context) =>
      context.canPop() ? context.pop() : context.go(AppRoutes.home);

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      appBar: AppBar(
        leading: IconButton(
          tooltip: l10n.commonClose,
          icon: const Icon(Icons.close_rounded),
          onPressed: () => _close(context),
        ),
        title: Text(l10n.createTitle),
      ),
      body: SafeArea(
        child: EmptyState(
          icon: Icons.add_circle_outline_rounded,
          title: l10n.createEmptyTitle,
          message: l10n.createEmptyBody,
        ),
      ),
    );
  }
}
