import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Typed access to the non-sensitive preferences kept in `SharedPreferences`
/// (theme, language, onboarding). Secrets go to `TokenStore`, never here.
class AppPreferences {
  /// Wraps an initialised [SharedPreferences] instance.
  AppPreferences(this._prefs);

  static const _themeModeKey = 'nova.pref.themeMode';
  static const _localeKey = 'nova.pref.locale';
  static const _onboardingSeenKey = 'nova.pref.onboardingSeen';

  final SharedPreferences _prefs;

  /// Persisted theme mode (defaults to following the system).
  ThemeMode get themeMode => switch (_prefs.getString(_themeModeKey)) {
    'light' => ThemeMode.light,
    'dark' => ThemeMode.dark,
    _ => ThemeMode.system,
  };

  /// Persists [mode].
  Future<void> setThemeMode(ThemeMode mode) =>
      _prefs.setString(_themeModeKey, mode.name);

  /// Persisted language code (`en`/`ar`); `null` means follow the system.
  String? get languageCode => _prefs.getString(_localeKey);

  /// Persists [code]; `null` restores "system default".
  Future<void> setLanguageCode(String? code) => code == null
      ? _prefs.remove(_localeKey)
      : _prefs.setString(_localeKey, code);

  /// Whether the first-run onboarding was completed or skipped.
  bool get onboardingSeen => _prefs.getBool(_onboardingSeenKey) ?? false;

  /// Marks onboarding as seen.
  Future<void> setOnboardingSeen({bool seen = true}) =>
      _prefs.setBool(_onboardingSeenKey, seen);

  static const _feedMutedKey = 'nova.pref.feedMuted';

  /// Whether the video feed starts muted (persisted across launches).
  bool get feedMuted => _prefs.getBool(_feedMutedKey) ?? false;

  /// Persists the feed mute switch.
  Future<void> setFeedMuted({required bool muted}) =>
      _prefs.setBool(_feedMutedKey, muted);

  static const _pendingUploadKey = 'nova.pref.pendingUpload';

  /// JSON of the video upload that was interrupted (resume record).
  String? get pendingUpload => _prefs.getString(_pendingUploadKey);

  /// Stores (or clears, with `null`) the interrupted-upload record.
  Future<void> setPendingUpload(String? json) => json == null
      ? _prefs.remove(_pendingUploadKey)
      : _prefs.setString(_pendingUploadKey, json);
}

/// Must be overridden in `bootstrap` (and in tests) with a real instance.
final sharedPreferencesProvider = Provider<SharedPreferences>(
  (ref) => throw UnimplementedError(
    'sharedPreferencesProvider must be overridden (see bootstrap()).',
  ),
);

/// Typed preferences facade.
final appPreferencesProvider = Provider<AppPreferences>(
  (ref) => AppPreferences(ref.watch(sharedPreferencesProvider)),
);
