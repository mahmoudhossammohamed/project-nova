import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:nova_app/app/nova_app.dart';
import 'package:nova_app/core/errors/crash_reporter.dart';
import 'package:nova_app/core/performance/app_timings.dart';
import 'package:nova_app/core/storage/app_preferences.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Starts the app: error hooks, licences, preferences, `ProviderScope`.
///
/// ```dart
/// // lib/main.dart
/// Future<void> main() => bootstrap();
/// ```
///
/// Plug in a real crash backend by passing a [CrashReporter]; [overrides]
/// lets flavours/tests replace providers (e.g. `appConfigProvider`).
Future<void> bootstrap({
  CrashReporter crashReporter = const NoopCrashReporter(),
  List<Override> overrides = const [],
}) async {
  // The app-start clock runs from here (`main`).
  final timings = AppTimings();
  await runZonedGuarded<Future<void>>(
    () async {
      WidgetsFlutterBinding.ensureInitialized();
      await crashReporter.initialize();
      _installErrorHooks(crashReporter);
      _registerFontLicenses();

      final preferences = await SharedPreferences.getInstance();

      runApp(
        ProviderScope(
          retry: (_, _) => null,
          overrides: [
            sharedPreferencesProvider.overrideWithValue(preferences),
            crashReporterProvider.overrideWithValue(crashReporter),
            appTimingsProvider.overrideWithValue(timings),
            ...overrides,
          ],
          child: const NovaApp(),
        ),
      );
    },
    (error, stackTrace) =>
        crashReporter.recordError(error, stackTrace, fatal: true),
  );
}

void _installErrorHooks(CrashReporter reporter) {
  FlutterError.onError = (details) {
    FlutterError.presentError(details);
    reporter.recordFlutterError(details);
  };
  // Errors outside the Flutter framework (platform channels, isolates).
  PlatformDispatcher.instance.onError = (error, stackTrace) {
    reporter.recordError(error, stackTrace, fatal: true);
    return true;
  };
}

/// Makes the bundled fonts' OFL licences appear in `showLicensePage`.
void _registerFontLicenses() {
  LicenseRegistry.addLicense(() async* {
    for (final (package, asset) in const [
      ('Inter (font)', 'assets/fonts/inter/OFL.txt'),
      (
        'IBM Plex Sans Arabic (font)',
        'assets/fonts/ibm_plex_sans_arabic/OFL.txt',
      ),
    ]) {
      final text = await rootBundle.loadString(asset);
      yield LicenseEntryWithLineBreaks([package], text);
    }
  });
}
