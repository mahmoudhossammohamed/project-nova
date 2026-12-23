import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/features/video_feed/playback/video_controller_pool.dart';
import 'package:nova_app/features/video_feed/playback/view_tracker.dart';
import 'package:nova_app/shared/video/player_handle.dart';

import '../../support/fake_player.dart';

PoolRequest req(String id, {bool hls = false}) => PoolRequest(
  id: id,
  sources: [
    if (hls) PlayerSource.network('https://cdn/$id.m3u8', isHls: true),
    PlayerSource.network('https://cdn/$id.mp4'),
  ],
);

void main() {
  late List<FakeHandle> created;
  late Set<String> failing;

  VideoControllerPool makePool({bool muted = false}) => VideoControllerPool(
    muted: muted,
    factory: (source) {
      final handle = FakeHandle(
        source,
        failInit: failing.any(source.location.contains),
      );
      created.add(handle);
      return handle;
    },
  );

  setUp(() {
    created = [];
    failing = {};
  });

  test('only the current video initialises first; neighbours wait', () async {
    final pool = makePool()..updateWindow([req('a'), req('b'), req('c')]);
    expect(created, hasLength(1));
    await pool['a']!.settled;
    await Future<void>.delayed(Duration.zero);
    expect(created, hasLength(3));
    pool.dispose();
  });

  test('hard cap: never holds more than maxPlayers', () async {
    final pool = makePool()
      ..updateWindow([req('a'), req('b'), req('c'), req('d'), req('e')]);
    expect(pool.length, 3);
    expect(pool.ids, {'a', 'b', 'c'});
    pool.dispose();
  });

  test('moving the window disposes exactly the dropped players', () async {
    final pool = makePool()..updateWindow([req('a'), req('b'), req('c')]);
    await pool['a']!.settled;
    await Future<void>.delayed(Duration.zero);
    pool.updateWindow([req('b'), req('c'), req('d')]);
    await Future<void>.delayed(Duration.zero);
    expect(pool.ids, {'b', 'c', 'd'});
    final disposed = created.where((h) => h.disposed).toList();
    expect(disposed, hasLength(1));
    expect(disposed.single.source.location, contains('/a.'));
    pool.dispose();
  });

  test('existing players are reused, not recreated', () async {
    final pool = makePool()..updateWindow([req('a'), req('b')]);
    final first = pool['a'];
    await first!.settled;
    await Future<void>.delayed(Duration.zero);
    final count = created.length;
    pool.updateWindow([req('b'), req('a')]);
    expect(pool['a'], same(first));
    expect(created.length, count);
    pool.dispose();
  });

  test('HLS failure falls back to MP4 on the same player', () async {
    failing = {'.m3u8'};
    final pool = makePool()..updateWindow([req('a', hls: true)]);
    final player = pool['a']!;
    await player.settled;
    expect(player.value.hasError, isFalse);
    expect(player.value.isInitialized, isTrue);
    expect(created, hasLength(2));
    expect(created.first.disposed, isTrue);
    expect(created.last.source.isHls, isFalse);
    pool.dispose();
  });

  test('all sources failing reports an error; retry recovers', () async {
    failing = {'/a.'};
    final pool = makePool()..updateWindow([req('a')]);
    final player = pool['a']!;
    await player.settled;
    expect(player.value.hasError, isTrue);
    failing = {};
    await pool.retry('a');
    expect(player.value.hasError, isFalse);
    expect(player.value.isInitialized, isTrue);
    pool.dispose();
  });

  test('retryFailed restarts only failed players, disposing the old', () async {
    final pool = makePool()..updateWindow([req('a'), req('b')]);
    await pool['a']!.settled;
    await Future<void>.delayed(Duration.zero);
    final [a, b] = created;
    // A playback error after a successful start (e.g. the network dropped).
    a.value = a.value.copyWith(hasError: true);

    pool.retryFailed();
    await pool['a']!.settled;
    await Future<void>.delayed(Duration.zero);
    expect(a.disposed, isTrue);
    expect(b.disposed, isFalse);
    expect(created, hasLength(3));
    expect(pool['a']!.value.hasError, isFalse);
    pool.dispose();
  });

  test('playOnly plays one video; pauseAll stops it', () async {
    final pool = makePool()..updateWindow([req('a'), req('b')]);
    await pool['a']!.settled;
    await Future<void>.delayed(Duration.zero);
    pool.playOnly('a');
    await Future<void>.delayed(Duration.zero);
    expect(created[0].playing, isTrue);
    expect(created[1].playing, isFalse);
    pool.pauseAll();
    await Future<void>.delayed(Duration.zero);
    expect(created[0].playing, isFalse);
    pool.dispose();
  });

  test('play requested before initialisation starts once ready', () async {
    final pool = makePool()..updateWindow([req('a')]);
    pool.playOnly('a');
    await pool['a']!.settled;
    expect(created.single.playing, isTrue);
    expect(created.single.looping, isTrue);
    pool.dispose();
  });

  test('mute applies to existing and later players', () async {
    final pool = makePool()..updateWindow([req('a')]);
    await pool['a']!.settled;
    pool.setMuted(muted: true);
    await Future<void>.delayed(Duration.zero);
    expect(created.single.volume, 0);
    pool.updateWindow([req('a'), req('b')]);
    await pool['a']!.settled;
    await Future<void>.delayed(Duration.zero);
    expect(created.last.volume, 0);
    pool.dispose();
  });

  test('dispose releases everything and ignores later windows', () async {
    final pool = makePool()..updateWindow([req('a'), req('b')]);
    await pool['a']!.settled;
    await Future<void>.delayed(Duration.zero);
    pool.dispose();
    await Future<void>.delayed(Duration.zero);
    expect(created.every((h) => h.disposed), isTrue);
    pool.updateWindow([req('c')]);
    expect(pool.length, 0);
  });

  test('a disposed-while-initialising player never plays', () async {
    final pool = makePool()..updateWindow([req('a')]);
    pool.playOnly('a');
    pool.updateWindow([req('b')]);
    await Future<void>.delayed(Duration.zero);
    expect(created.first.disposed, isTrue);
    expect(created.first.playing, isFalse);
    pool.dispose();
  });

  group('ViewTracker', () {
    test('accumulates only playing time', () {
      var now = DateTime(2025);
      final tracker = ViewTracker(
        'v',
        now: () => now,
        videoLength: const Duration(seconds: 10),
      )..play();
      now = now.add(const Duration(seconds: 4));
      tracker.pause();
      now = now.add(const Duration(seconds: 30));
      expect(tracker.watched, const Duration(seconds: 4));
      expect(tracker.shouldReport, isTrue);
      expect(tracker.completed, isFalse);
      tracker.play();
      now = now.add(const Duration(seconds: 5));
      expect(tracker.completed, isTrue);
    });

    test('under a second is not reported; looping counts as completed', () {
      var now = DateTime(2025);
      final tracker = ViewTracker('v', now: () => now)..play();
      now = now.add(const Duration(milliseconds: 400));
      tracker.pause();
      expect(tracker.shouldReport, isFalse);
      tracker.looped();
      expect(tracker.completed, isTrue);
    });
  });
}
