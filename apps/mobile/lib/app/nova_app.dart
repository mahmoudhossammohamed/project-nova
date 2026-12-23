import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/app/router/app_router.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/l10n/locale_controller.dart';
import 'package:nova_app/core/media/image_disk_cache.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/theme_mode_controller.dart';
import 'package:nova_app/features/auth/domain/entities/auth_state.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/runtime_config/runtime_config_providers.dart';
import 'package:nova_app/features/video_feed/presentation/controllers/feed_controller.dart';

/// Root widget: wires the router, theme (light/dark + persisted mode) and the
/// locale (persisted choice or system) into a [MaterialApp].
class NovaApp extends ConsumerWidget {
  /// Creates the app. Must run inside a `ProviderScope`.
  const NovaApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final router = ref.watch(routerProvider);
    final config = ref.watch(appConfigProvider);
    final locale = ref.watch(effectiveLocaleProvider);
    final themeMode = ref.watch(themeModeControllerProvider);
    // Starts loading `GET /config` at launch; failures fall back to defaults.
    ref.watch(runtimeConfigProvider);
    // Cached pictures belong to the account that was signed in. This covers
    // every way out: logout, expiry, deletion and a dead session at launch.
    ref.listen(authStateProvider, (previous, next) {
      if (next is AuthUnauthenticated && previous is! AuthUnauthenticated) {
        unawaited(clearImageCaches());
      }
    });
    // So do the feeds held in memory: the next account starts from scratch.
    // Reset at sign-in, so nothing reloads a feed without a session.
    ref.listen(currentUserProvider.select((user) => user?.id), (_, next) {
      if (next == null) return;
      ref
        ..invalidate(feedProvider)
        ..invalidate(feedPositionProvider);
    });

    return MaterialApp.router(
      title: config.appName,
      debugShowCheckedModeBanner: false,
      routerConfig: router,
      locale: locale,
      supportedLocales: supportedLocales,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      theme: AppTheme.light(locale.languageCode),
      darkTheme: AppTheme.dark(locale.languageCode),
      themeMode: themeMode,
    );
  }
}
