import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';

/// Placeholder for deep-link targets whose feature is not built yet
/// (`/u/:username`, `/v/:id`, `/p/:id`). The routes, redirects and links are
/// real; the owning feature replaces the screen builder in
/// `lib/app/router/app_router.dart`.
class DeepLinkPlaceholderScreen extends StatelessWidget {
  /// Creates the placeholder for the link target [reference] (e.g. `@alice`).
  const DeepLinkPlaceholderScreen({required this.reference, super.key});

  /// Human-readable target shown as the app-bar title.
  final String reference;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(reference)),
      body: SafeArea(
        child: EmptyState(
          icon: Icons.hourglass_empty_rounded,
          title: l10n.deepLinkUnavailableTitle,
          message: l10n.deepLinkUnavailableBody,
          actionLabel: l10n.goHome,
          onAction: () => context.go(AppRoutes.home),
        ),
      ),
    );
  }
}
