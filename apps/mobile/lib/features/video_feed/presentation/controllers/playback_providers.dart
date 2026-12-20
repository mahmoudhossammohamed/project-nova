import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/storage/app_preferences.dart';
import 'package:nova_app/core/utils/app_logger.dart';
import 'package:nova_app/features/video_feed/playback/video_controller_pool.dart';
import 'package:nova_app/features/video_feed/playback/view_tracker.dart';
import 'package:nova_app/shared/video/player_providers.dart';
import 'package:nova_app/shared/video/video_repository.dart';

/// The single player pool of the app: only one feed is visible at a time, so
/// one pool (cap 3 native players) serves all three tabs.
final videoPoolProvider = Provider<VideoControllerPool>((ref) {
  final pool = VideoControllerPool(
    factory: ref.watch(playerHandleFactoryProvider),
    muted: ref.read(appPreferencesProvider).feedMuted,
  );
  ref.onDispose(pool.dispose);
  return pool;
});

/// Mute switch of the feed, persisted in the preferences.
class FeedMutedNotifier extends Notifier<bool> {
  @override
  bool build() => ref.read(appPreferencesProvider).feedMuted;

  /// Flips the switch, applies it to the live players and persists it.
  void toggle() {
    state = !state;
    ref.read(videoPoolProvider).setMuted(muted: state);
    unawaited(ref.read(appPreferencesProvider).setFeedMuted(muted: state));
  }
}

/// Whether the feed is muted.
final feedMutedProvider = NotifierProvider<FeedMutedNotifier, bool>(
  FeedMutedNotifier.new,
);

/// Sends view reports; failures are swallowed (a view is best-effort).
class ViewReporter {
  /// Creates the reporter.
  ViewReporter(this._repository);

  final VideoRepository _repository;

  /// Reports [tracker] if the video was watched long enough.
  Future<void> report(ViewTracker tracker) async {
    tracker.pause();
    if (!tracker.shouldReport) return;
    try {
      await _repository.reportView(
        tracker.videoId,
        watchedMs: tracker.watched.inMilliseconds,
        completed: tracker.completed,
      );
    } on AppFailure catch (failure) {
      AppLogger.debug('view report failed: ${failure.code}');
    }
  }
}

/// View reporter.
final viewReporterProvider = Provider<ViewReporter>(
  (ref) => ViewReporter(ref.watch(videoRepositoryProvider)),
);
