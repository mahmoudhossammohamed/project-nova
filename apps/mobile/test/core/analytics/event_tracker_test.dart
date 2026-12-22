import 'package:fake_async/fake_async.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/analytics/event_tracker.dart';
import 'package:nova_app/core/errors/app_failure.dart';

class _Sink implements EventSink {
  final List<Map<String, Object?>> batches = [];
  final List<AppFailure> failures = [];

  @override
  Future<void> send(Map<String, Object?> batch) async {
    if (failures.isNotEmpty) throw failures.removeAt(0);
    batches.add(batch);
  }

  List<Map<String, Object?>> get sentEvents => [
    for (final b in batches)
      for (final e in b['events']! as List<Object?>) e! as Map<String, Object?>,
  ];
}

void main() {
  var seq = 0;
  EventTracker tracker(_Sink sink, {int batchSize = 50, int maxBuffered = 500}) =>
      EventTracker(
        sink: sink,
        platform: 'android',
        appVersion: () => '1.2.3',
        now: () => DateTime.utc(2026, 1, 2, 3, 4, 5),
        newId: () => 'id-${seq++}',
        batchSize: batchSize,
        maxBuffered: maxBuffered,
      );

  setUp(() => seq = 0);

  test('builds API-shaped events and batches', () async {
    final sink = _Sink();
    final t = tracker(sink)
      ..track(
        ClientEventType.videoViewStart,
        videoId: 'v1',
        properties: {'startupMs': 420},
      );
    await t.flush();

    expect(sink.batches, hasLength(1));
    final batch = sink.batches.single;
    expect(batch['platform'], 'android');
    expect(batch['appVersion'], '1.2.3');
    expect(sink.sentEvents.single, {
      'eventId': 'id-0',
      'type': 'video_view_start',
      'schemaVersion': 1,
      'occurredAt': '2026-01-02T03:04:05.000Z',
      'sessionId': t.sessionId,
      'videoId': 'v1',
      'properties': {'startupMs': 420},
    });
    expect(t.pending, 0);
    t.dispose();
  });

  test('random ids are v4 UUIDs', () {
    final id = randomUuidV4();
    expect(
      id,
      matches(
        RegExp(
          r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
        ),
      ),
    );
    expect(randomUuidV4(), isNot(id));
  });

  test('sends a full batch immediately and splits large buffers', () async {
    final sink = _Sink();
    final t = tracker(sink, batchSize: 2);
    for (var i = 0; i < 5; i++) {
      t.track(ClientEventType.videoImpression, videoId: 'v$i');
    }
    await t.flush();
    expect(sink.batches.map((b) => (b['events']! as List).length), [2, 2, 1]);
    expect(t.pending, 0);
    t.dispose();
  });

  test('flushes a partial batch after the interval', () {
    fakeAsync((async) {
      final sink = _Sink();
      final t = tracker(sink)..track(ClientEventType.videoImpression);
      async.elapse(const Duration(seconds: 14));
      expect(sink.batches, isEmpty);
      async.elapse(const Duration(seconds: 2));
      expect(sink.batches, hasLength(1));
      t.dispose();
    });
  });

  test('keeps events on transient failures and retries the same ids', () async {
    final sink = _Sink()..failures.add(const OfflineFailure());
    final t = tracker(sink)..track(ClientEventType.videoImpression);
    await t.flush();
    expect(sink.batches, isEmpty);
    expect(t.pending, 1);

    sink.failures.add(const ServerFailure(statusCode: 503));
    await t.flush();
    expect(t.pending, 1);

    await t.flush();
    expect(t.pending, 0);
    expect(sink.sentEvents.single['eventId'], 'id-0');
    t.dispose();
  });

  test('drops a rejected batch instead of retrying it forever', () async {
    final sink = _Sink()..failures.add(const ValidationFailure());
    final t = tracker(sink)
      ..track(ClientEventType.videoImpression)
      ..track(ClientEventType.videoSkipped);
    await t.flush();
    expect(t.pending, 0);
    expect(sink.batches, isEmpty);
    t.dispose();
  });

  test('bounds the buffer by dropping the oldest events', () async {
    final sink = _Sink();
    final t = tracker(sink, batchSize: 100, maxBuffered: 3);
    for (final type in [
      ClientEventType.videoImpression,
      ClientEventType.videoViewStart,
      ClientEventType.videoReplay,
      ClientEventType.videoCompleted,
    ]) {
      t.track(type);
    }
    expect(t.pending, 3);
    await t.flush();
    expect(sink.sentEvents.map((e) => e['type']), [
      'video_view_start',
      'video_replay',
      'video_completed',
    ]);
    t.dispose();
  });

  test('concurrent flushes share one request', () async {
    final sink = _Sink();
    final t = tracker(sink)..track(ClientEventType.videoImpression);
    await Future.wait([t.flush(), t.flush()]);
    expect(sink.batches, hasLength(1));
    t.dispose();
  });

  test('ignores events after dispose', () async {
    final sink = _Sink();
    final t = tracker(sink)..dispose();
    t.track(ClientEventType.videoImpression);
    await t.flush();
    expect(t.pending, 0);
    expect(sink.batches, isEmpty);
  });
}
