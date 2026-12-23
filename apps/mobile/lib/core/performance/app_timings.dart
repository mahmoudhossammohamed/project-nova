import 'dart:developer' as developer;

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Measures the two waits users feel: app start until the first screen, and a
/// swipe until the new video's first frame.
///
/// Debug and profile builds print `[perf]` lines and add DevTools timeline
/// events; nothing is printed in release builds.
class AppTimings {
  /// Starts the app-start clock; inject [clock] (monotonic) in tests.
  AppTimings({Duration Function()? clock, void Function(String line)? log})
    : _clock = clock ?? _stopwatch(),
      _log = log ?? _print {
    _startedAt = _clock();
  }

  final Duration Function() _clock;
  final void Function(String line) _log;
  late final Duration _startedAt;

  Duration? _firstScreen;
  ({String videoId, Duration at})? _swipe;
  Duration? _lastSwipe;

  /// App start until the first screen after the splash.
  Duration? get startToFirstScreen => _firstScreen;

  /// Latest swipe until the new video's first frame.
  Duration? get lastSwipeToFirstFrame => _lastSwipe;

  /// The first screen is visible (only the first call counts).
  void firstScreen(String route, {required bool savedSession}) {
    if (_firstScreen != null) return;
    final took = _firstScreen = _clock() - _startedAt;
    _report(
      'app start → first screen',
      took,
      '$route, ${savedSession ? 'saved session' : 'asked the server'}',
    );
  }

  /// The viewer swiped to [videoId].
  void swiped(String videoId) => _swipe = (videoId: videoId, at: _clock());

  /// [videoId] painted a frame.
  void firstFrame(String videoId) {
    final swipe = _swipe;
    if (swipe == null || swipe.videoId != videoId) return;
    _swipe = null;
    final took = _lastSwipe = _clock() - swipe.at;
    _report('swipe → first frame', took, videoId);
  }

  void _report(String what, Duration took, String detail) {
    developer.Timeline.instantSync(
      'nova.timing',
      arguments: {'what': what, 'ms': took.inMilliseconds},
    );
    _log('[perf] $what: ${took.inMilliseconds} ms ($detail)');
  }

  static Duration Function() _stopwatch() {
    final watch = Stopwatch()..start();
    return () => watch.elapsed;
  }

  static void _print(String line) {
    if (!kReleaseMode) debugPrint(line);
  }
}

/// The app's timings; `bootstrap` overrides it with the one started in `main`.
final appTimingsProvider = Provider<AppTimings>((ref) => AppTimings());
