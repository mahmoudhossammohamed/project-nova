import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/locale_controller.dart';
import 'package:nova_app/core/theme/theme_mode_controller.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/settings/data/settings_repository.dart';
import 'package:nova_app/features/settings/domain/settings_models.dart';
import 'package:nova_app/shared/models/settings_view.dart';

/// Server settings seeded from `GET /me`; every change is applied
/// optimistically, sent with `PATCH /me/settings` and rolled back on error.
class SettingsNotifier extends Notifier<SettingsView> {
  @override
  SettingsView build() =>
      ref.watch(currentUserProvider)?.settings ?? const SettingsView();

  /// Applies [patch] (JSON keys) by mapping it onto a new [SettingsView].
  /// Rethrows [AppFailure] after restoring the previous value.
  Future<void> update(Map<String, Object?> patch) async {
    final before = state;
    state = SettingsView.fromJson({...before.toJson(), ...patch});
    try {
      final saved = await ref
          .read(settingsRepositoryProvider)
          .updateSettings(patch);
      if (!ref.mounted) return;
      state = saved;
    } on AppFailure {
      if (ref.mounted) state = before;
      rethrow;
    }
  }

  /// Changes theme locally (persisted) and on the server (best effort).
  Future<void> setTheme(ThemeMode mode) async {
    await ref.read(themeModeControllerProvider.notifier).select(mode);
    if (!ref.mounted) return;
    unawaited(_quiet({'theme': mode.name}));
  }

  /// Changes language locally (persisted) and on the server (best effort).
  Future<void> setLanguage(Locale? locale) async {
    await ref.read(localeControllerProvider.notifier).select(locale);
    if (!ref.mounted) return;
    if (locale != null) unawaited(_quiet({'language': locale.languageCode}));
  }

  Future<void> _quiet(Map<String, Object?> patch) async {
    try {
      await update(patch);
    } on AppFailure {
      // Local choice stays; the server copy syncs on the next change.
    }
  }
}

/// Current user's settings.
final settingsProvider = NotifierProvider<SettingsNotifier, SettingsView>(
  SettingsNotifier.new,
);

/// Notification preferences with optimistic toggles.
class NotificationPrefsNotifier extends AsyncNotifier<NotificationPrefs> {
  @override
  Future<NotificationPrefs> build() =>
      ref.watch(settingsRepositoryProvider).notificationPrefs();

  /// Sets one channel of [group]; reverts and rethrows on failure.
  Future<void> setChannel(String group, {bool? inApp, bool? push}) async {
    final before = state.value;
    if (before == null) return;
    final next = before.withGroup(
      group,
      before.of(group).copyWith(inApp: inApp, push: push),
    );
    state = AsyncData(next);
    try {
      final saved = await ref
          .read(settingsRepositoryProvider)
          .updateNotificationPrefs(next);
      if (ref.mounted) state = AsyncData(saved);
    } on AppFailure {
      if (ref.mounted) state = AsyncData(before);
      rethrow;
    }
  }
}

/// Notification preferences.
final notificationPrefsProvider =
    AsyncNotifierProvider.autoDispose<
      NotificationPrefsNotifier,
      NotificationPrefs
    >(NotificationPrefsNotifier.new);

/// Active sessions with optimistic revoke.
class SessionsNotifier extends AsyncNotifier<List<SessionView>> {
  @override
  Future<List<SessionView>> build() =>
      ref.watch(settingsRepositoryProvider).sessions();

  /// Revokes [session]; restores the list on failure.
  Future<void> revoke(SessionView session) async {
    final before = state.value ?? const <SessionView>[];
    state = AsyncData([
      for (final s in before)
        if (s.id != session.id) s,
    ]);
    try {
      await ref.read(settingsRepositoryProvider).revokeSession(session.id);
    } on AppFailure {
      if (ref.mounted) state = AsyncData(before);
      rethrow;
    }
  }
}

/// Signed-in devices.
final sessionsProvider =
    AsyncNotifierProvider.autoDispose<SessionsNotifier, List<SessionView>>(
      SessionsNotifier.new,
    );

/// Verification overview: levels and the latest request (`null` request =
/// none filed yet).
final verificationOverviewProvider =
    FutureProvider.autoDispose<VerificationOverview>(
      (ref) => ref.watch(settingsRepositoryProvider).verificationOverview(),
    );
