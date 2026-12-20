import 'dart:developer' as developer;

import 'package:flutter/foundation.dart';

/// Minimal logger. Output is limited to debug builds and **must never
/// contain tokens, passwords or personal data** – log identifiers and codes.
abstract final class AppLogger {
  /// Debug-level diagnostics (no-op in release/profile).
  static void debug(String message, {String tag = 'nova'}) {
    if (kDebugMode) developer.log(message, name: tag);
  }

  /// Warnings/errors (still debug-only; send real errors to `CrashReporter`).
  static void error(
    String message, {
    Object? error,
    StackTrace? stackTrace,
    String tag = 'nova',
  }) {
    if (kDebugMode) {
      developer.log(
        message,
        name: tag,
        level: 1000,
        error: error,
        stackTrace: stackTrace,
      );
    }
  }
}
