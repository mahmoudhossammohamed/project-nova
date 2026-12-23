import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/locale_controller.dart';
import 'package:nova_app/core/theme/theme_mode_controller.dart';
import 'package:nova_app/features/auth/domain/entities/auth_state.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/settings/presentation/settings_providers.dart';
import 'package:nova_app/shared/models/settings_view.dart';

/// Reconciles the language and theme with the account when a session starts
/// (login or restored session): where the server value differs from the local
/// one the **server wins** and is persisted locally. After a fresh
/// registration the device choices are pushed to the server instead.
Future<void> syncServerSettings(
  Ref ref,
  SettingsView server, {
  bool fresh = false,
}) async {
  final locale = ref.read(localeControllerProvider);
  final themeMode = ref.read(themeModeControllerProvider);
  if (fresh) {
    final patch = <String, Object?>{
      if (locale != null) 'language': locale.languageCode,
      if (themeMode != ThemeMode.system) 'theme': themeMode.name,
    };
    if (patch.isEmpty) return;
    try {
      await ref.read(settingsProvider.notifier).update(patch);
    } on AppFailure {
      // The local choice stays; it syncs on the next change.
    }
    return;
  }
  final effective = ref.read(effectiveLocaleProvider);
  final serverLocale = supportedLocales
      .where((l) => l.languageCode == server.language)
      .firstOrNull;
  if (serverLocale != null && serverLocale != effective) {
    await ref.read(localeControllerProvider.notifier).select(serverLocale);
    if (!ref.mounted) return;
  }
  final serverTheme = ThemeMode.values
      .where((m) => m.name == server.theme)
      .firstOrNull;
  if (serverTheme != null && serverTheme != themeMode) {
    await ref.read(themeModeControllerProvider.notifier).select(serverTheme);
  }
}

/// Runs [syncServerSettings] once per signed-in user id, with the server's
/// answer (never with the saved profile, whose settings may be stale). Watched
/// by the app shell.
final settingsSyncProvider = Provider<void>((ref) {
  final user = ref.watch(
    authStateProvider.select(
      (s) => s is AuthAuthenticated && s.confirmed ? s.user.id : null,
    ),
  );
  if (user == null) return;
  final fresh = ref.read(freshRegistrationProvider);
  final settings = ref.read(currentUserProvider)!.settings;
  unawaited(
    Future<void>.microtask(() async {
      if (!ref.mounted) return;
      if (fresh) ref.read(freshRegistrationProvider.notifier).state = false;
      await syncServerSettings(ref, settings, fresh: fresh);
    }),
  );
});
