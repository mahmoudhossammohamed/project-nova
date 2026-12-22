import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';

/// Shown for unknown routes and for deep links the app can’t map.
class NotFoundScreen extends StatelessWidget {
  /// Creates the screen.
  const NotFoundScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: EmptyState(
          icon: Icons.search_off_rounded,
          title: l10n.notFoundTitle,
          message: l10n.notFoundBody,
          actionLabel: l10n.goHome,
          onAction: () => context.go(AppRoutes.home),
        ),
      ),
    );
  }
}
