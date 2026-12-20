import 'dart:ui';

import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/storage/app_preferences.dart';

/// Languages the app ships translations for.
const supportedLocales = <Locale>[Locale('en'), Locale('ar')];

/// Locale used when the system language is not supported.
const fallbackLocale = Locale('en');

/// Picks the supported locale matching [candidate] (language code only).
Locale resolveSupportedLocale(Locale? candidate) {
  for (final locale in supportedLocales) {
    if (locale.languageCode == candidate?.languageCode) return locale;
  }
  return fallbackLocale;
}

/// Whether [locale] is written right-to-left.
bool isRtlLocale(Locale locale) =>
    const {'ar', 'fa', 'he', 'ur'}.contains(locale.languageCode);

/// User-selected language: `null` follows the system.
class LocaleController extends Notifier<Locale?> {
  @override
  Locale? build() {
    final code = ref.watch(appPreferencesProvider).languageCode;
    if (code == null) return null;
    final match = supportedLocales.where((l) => l.languageCode == code);
    return match.isEmpty ? null : match.first;
  }

  /// Selects [locale] (`null` = follow system) and persists the choice.
  Future<void> select(Locale? locale) async {
    state = locale;
    await ref
        .read(appPreferencesProvider)
        .setLanguageCode(locale?.languageCode);
  }
}

/// The explicit language choice (`null` = system).
final localeControllerProvider = NotifierProvider<LocaleController, Locale?>(
  LocaleController.new,
);

/// Tracks the device language (updates when the user changes it in the OS).
class SystemLocaleNotifier extends Notifier<Locale>
    with WidgetsBindingObserver {
  @override
  Locale build() {
    WidgetsBinding.instance.addObserver(this);
    ref.onDispose(() => WidgetsBinding.instance.removeObserver(this));
    return resolveSupportedLocale(PlatformDispatcher.instance.locale);
  }

  @override
  void didChangeLocales(List<Locale>? locales) {
    state = resolveSupportedLocale(locales?.firstOrNull);
  }
}

/// The device language, mapped to a supported locale.
final systemLocaleProvider = NotifierProvider<SystemLocaleNotifier, Locale>(
  SystemLocaleNotifier.new,
);

/// The locale the UI actually renders in (selection, else system, else `en`).
final effectiveLocaleProvider = Provider<Locale>((ref) {
  final selected = ref.watch(localeControllerProvider);
  return selected ?? ref.watch(systemLocaleProvider);
});
