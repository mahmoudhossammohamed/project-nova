import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';

/// Shown while the stored session is restored. When restoring fails because
/// the server is unreachable it offers a retry (the router leaves the splash
/// automatically once `AuthController` resolves).
class SplashScreen extends ConsumerWidget {
  /// Creates the screen.
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final auth = ref.watch(authControllerProvider);
    final failure = auth.hasError && auth.error is AppFailure
        ? auth.error! as AppFailure
        : null;

    return Material(
      color: context.colors.surface,
      child: OfflineBannerScope(
        child: Scaffold(
          body: SafeArea(
            child: failure != null
                ? ErrorState(
                    failure: failure,
                    title: l10n.splashRetryTitle,
                    onRetry: () => ref.invalidate(authControllerProvider),
                  )
                : Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const NovaLogoMark(size: 96),
                        const SizedBox(height: NovaSpacing.xl),
                        Semantics(
                          header: true,
                          child: Text(
                            ref.watch(appConfigProvider).appName,
                            style: context.text.headlineMedium,
                          ),
                        ),
                        const SizedBox(height: NovaSpacing.xxl),
                        Semantics(
                          label: l10n.commonLoading,
                          child: const SizedBox.square(
                            dimension: 24,
                            child: CircularProgressIndicator(strokeWidth: 2.5),
                          ),
                        ),
                      ],
                    ),
                  ),
          ),
        ),
      ),
    );
  }
}
