import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/utils/app_logger.dart';

/// Hook for crash/error reporting backends (Sentry, Crashlytics, …).
///
/// The default [NoopCrashReporter] only logs in debug builds. To plug in a
/// real backend implement this interface and override [crashReporterProvider]
/// (or pass it to `bootstrap`).
abstract interface class CrashReporter {
  /// Called once before `runApp`.
  Future<void> initialize();

  /// Records a caught or uncaught error.
  void recordError(
    Object error,
    StackTrace? stackTrace, {
    String? reason,
    bool fatal = false,
  });

  /// Records a Flutter framework error.
  void recordFlutterError(FlutterErrorDetails details);

  /// Associates reports with an opaque user id (never email/username).
  void setUserId(String? userId);
}

/// Default reporter: debug logging only, no network, no persistence.
class NoopCrashReporter implements CrashReporter {
  /// Creates the no-op reporter.
  const NoopCrashReporter();

  @override
  Future<void> initialize() async {}

  @override
  void recordError(
    Object error,
    StackTrace? stackTrace, {
    String? reason,
    bool fatal = false,
  }) {
    AppLogger.error(
      reason ?? (fatal ? 'Fatal error' : 'Error'),
      error: error,
      stackTrace: stackTrace,
      tag: 'crash',
    );
  }

  @override
  void recordFlutterError(FlutterErrorDetails details) {
    AppLogger.error(
      details.exceptionAsString(),
      stackTrace: details.stack,
      tag: 'flutter',
    );
  }

  @override
  void setUserId(String? userId) {}
}

/// The active [CrashReporter].
final crashReporterProvider = Provider<CrashReporter>(
  (ref) => const NoopCrashReporter(),
);
