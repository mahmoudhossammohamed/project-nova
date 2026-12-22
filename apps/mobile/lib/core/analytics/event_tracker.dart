import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/config/package_info_provider.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/utils/app_logger.dart';

/// Client event types accepted by `POST /events`. Engagement events (likes,
/// comments, follows…) are emitted by the server, never by the app.
enum ClientEventType {
  /// A video became the visible page.
  videoImpression('video_impression'),

  /// First frame played; carries `startupMs`.
  videoViewStart('video_view_start'),

  /// The viewer watched (nearly) all of the clip.
  videoCompleted('video_completed'),

  /// The clip looped.
  videoReplay('video_replay'),

  /// The viewer moved on before the end.
  videoSkipped('video_skipped'),

  /// Playback failed; carries `code` and `fatal`.
  playbackError('playback_error');

  const ClientEventType(this.wire);

  /// Name on the wire.
  final String wire;
}

/// Sends one batch; implementations throw [AppFailure] on errors.
abstract interface class EventSink {
  /// `POST /events`.
  Future<void> send(Map<String, Object?> batch);
}

/// [EventSink] over the REST API (works signed in or anonymous).
class ApiEventSink implements EventSink {
  /// Creates the sink.
  ApiEventSink(this._api);

  final ApiClient _api;

  @override
  Future<void> send(Map<String, Object?> batch) async {
    await _api.post('/events', data: batch);
  }
}

/// Random RFC 4122 version-4 UUID (the idempotency key of an event).
String randomUuidV4([Random? random]) {
  final rng = random ?? Random.secure();
  final bytes = List<int>.generate(16, (_) => rng.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
      '${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
}

/// Buffers client analytics events and sends them in batches.
///
/// * Every event gets a device-generated UUID, so a retried batch is
///   deduplicated by the server.
/// * A batch is sent once [batchSize] events are buffered, after
///   [flushInterval], and when the app goes to the background ([flush]).
/// * Offline, timeout, rate-limit and 5xx failures keep the events for the
///   next attempt; any other failure drops the batch – a rejected event can
///   never succeed on retry.
/// * The buffer is bounded by [maxBuffered] (oldest dropped first), so
///   analytics can never grow memory without limit during long outages.
/// * Analytics is best effort: nothing here throws into the UI.
class EventTracker {
  /// Creates the tracker.
  EventTracker({
    required EventSink sink,
    required String platform,
    String? Function()? appVersion,
    DateTime Function()? now,
    String Function()? newId,
    this.batchSize = 50,
    this.maxBuffered = 500,
    this.flushInterval = const Duration(seconds: 15),
  }) : _sink = sink,
       _platform = platform,
       _appVersion = appVersion ?? (() => null),
       _now = now ?? DateTime.now,
       _newId = newId ?? randomUuidV4,
       sessionId = randomUuidV4();

  /// Events per request (the server accepts up to 100).
  final int batchSize;

  /// Upper bound of buffered events.
  final int maxBuffered;

  /// Delay before a partial batch is sent.
  final Duration flushInterval;

  /// Identifies this app run.
  final String sessionId;

  final EventSink _sink;
  final String _platform;
  final String? Function() _appVersion;
  final DateTime Function() _now;
  final String Function() _newId;
  final List<Map<String, Object?>> _buffer = [];
  Timer? _timer;
  Future<void>? _inFlight;
  bool _disposed = false;

  /// Buffered, not yet delivered events.
  int get pending => _buffer.length;

  /// Records one event.
  void track(
    ClientEventType type, {
    String? videoId,
    Map<String, Object?> properties = const {},
  }) {
    if (_disposed) return;
    _buffer.add({
      'eventId': _newId(),
      'type': type.wire,
      'schemaVersion': 1,
      'occurredAt': _now().toUtc().toIso8601String(),
      'sessionId': sessionId,
      if (videoId != null) 'videoId': videoId,
      if (properties.isNotEmpty) 'properties': properties,
    });
    if (_buffer.length > maxBuffered) {
      _buffer.removeRange(0, _buffer.length - maxBuffered);
    }
    if (_buffer.length >= batchSize) {
      unawaited(flush());
    } else {
      _timer ??= Timer(flushInterval, () {
        _timer = null;
        unawaited(flush());
      });
    }
  }

  /// Sends everything buffered, one request at a time.
  Future<void> flush() {
    if (_disposed) return Future.value();
    return _inFlight ??= _drain().whenComplete(() => _inFlight = null);
  }

  Future<void> _drain() async {
    while (_buffer.isNotEmpty && !_disposed) {
      final batch = _buffer.take(batchSize).toList();
      try {
        await _sink.send({
          'platform': _platform,
          'appVersion': ?_appVersion(),
          'events': batch,
        });
      } on AppFailure catch (failure) {
        if (failure.isTransient) {
          AppLogger.debug('analytics flush deferred: $failure');
          return;
        }
        AppLogger.debug('analytics batch dropped: $failure');
      } on Object catch (error) {
        AppLogger.debug('analytics batch dropped: $error');
      }
      // Delivered or permanently rejected: never resend these events.
      _buffer.removeWhere((e) => batch.any((b) => identical(b, e)));
    }
  }

  /// Stops the timer; unsent events are discarded.
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    _timer = null;
  }
}

/// Platform name expected by the API.
String analyticsPlatform() {
  if (kIsWeb) return 'web';
  return switch (defaultTargetPlatform) {
    TargetPlatform.iOS => 'ios',
    TargetPlatform.android => 'android',
    _ => 'web',
  };
}

/// The app-wide tracker.
final eventTrackerProvider = Provider<EventTracker>((ref) {
  final tracker = EventTracker(
    sink: ApiEventSink(ref.watch(apiClientProvider)),
    platform: analyticsPlatform(),
    appVersion: () => ref.read(packageInfoProvider).valueOrNull?.version,
  );
  ref.onDispose(tracker.dispose);
  return tracker;
});
