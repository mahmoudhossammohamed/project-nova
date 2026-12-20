import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/features/stories/domain/story_timeline.dart';

void main() {
  test('advances with ticks and reports completion', () {
    final t = StoryTimeline(count: 2)..start();
    expect(t.tick(const Duration(seconds: 2)), isFalse);
    expect(t.progress, closeTo(0.4, 1e-9));
    expect(t.tick(const Duration(seconds: 3)), isTrue);
    expect(t.progress, 1);
  });

  test('pause freezes progress and resume continues', () {
    final t = StoryTimeline(count: 1)
      ..start()
      ..pause();
    expect(t.tick(const Duration(seconds: 10)), isFalse);
    expect(t.progress, 0);
    t.resume();
    expect(t.tick(const Duration(seconds: 1)), isFalse);
    expect(t.progress, closeTo(0.2, 1e-9));
  });

  test('video length overrides the image duration', () {
    final t = StoryTimeline(count: 1)
      ..start(length: const Duration(seconds: 20));
    t.tick(const Duration(seconds: 10));
    expect(t.progress, 0.5);
  });

  test('next stops at the last story; previous restarts or goes back', () {
    final t = StoryTimeline(count: 3)..start();
    expect(t.next(), isTrue);
    expect(t.next(), isTrue);
    expect(t.next(), isFalse);
    expect(t.index, 2);
    t.tick(const Duration(seconds: 3));
    t.previous();
    expect(t.index, 2); // more than 2s in: restart the current one
    expect(t.progress, 0);
    t.previous();
    expect(t.index, 1);
  });

  test('segment progress: past full, current partial, future empty', () {
    final t = StoryTimeline(count: 3, index: 1)..start();
    t.tick(const Duration(milliseconds: 2500));
    expect(t.segmentProgress(0), 1);
    expect(t.segmentProgress(1), 0.5);
    expect(t.segmentProgress(2), 0);
  });
}
