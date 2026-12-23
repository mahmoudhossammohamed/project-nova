import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/features/video_feed/playback/prefetch_policy.dart';

void main() {
  const policy = PrefetchPolicy();

  PrefetchPlan plan({
    int index = 5,
    int itemCount = 20,
    int? previousIndex = 4,
    Duration? interval = const Duration(seconds: 3),
    bool online = true,
    bool memoryPressure = false,
    bool buffering = false,
    Duration? bufferAhead,
    bool reachedEnd = false,
  }) => policy.plan(
    PrefetchInputs(
      index: index,
      itemCount: itemCount,
      previousIndex: previousIndex,
      sinceLastPageChange: interval,
      online: online,
      memoryPressure: memoryPressure,
      currentBuffering: buffering,
      bufferAhead: bufferAhead,
      reachedEnd: reachedEnd,
    ),
  );

  group('player window', () {
    test('default: current, next, then previous', () {
      expect(plan().playerOrder, [5, 6, 4]);
    });

    test('scrolling backwards warms the previous video first', () {
      expect(plan(previousIndex: 6).playerOrder, [5, 4, 6]);
    });

    test('fast forward flinging warms two ahead and none behind', () {
      expect(plan(interval: const Duration(milliseconds: 300)).playerOrder, [
        5,
        6,
        7,
      ]);
    });

    test('a fast backward swipe is not treated as a forward fling', () {
      expect(
        plan(
          previousIndex: 6,
          interval: const Duration(milliseconds: 300),
        ).playerOrder,
        [5, 4, 6],
      );
    });

    test('memory pressure keeps only the current video', () {
      expect(
        plan(
          memoryPressure: true,
          interval: const Duration(milliseconds: 300),
        ).playerOrder,
        [5],
      );
    });

    test(
      'poor buffer health warms only the next video in scroll direction',
      () {
        expect(plan(buffering: true).playerOrder, [5, 6]);
        expect(
          plan(bufferAhead: const Duration(milliseconds: 500)).playerOrder,
          [5, 6],
        );
        expect(plan(buffering: true, previousIndex: 6).playerOrder, [5, 4]);
        expect(plan(bufferAhead: const Duration(seconds: 5)).playerOrder, [
          5,
          6,
          4,
        ]);
      },
    );

    test('stays within the loaded items', () {
      expect(plan(index: 0, previousIndex: null).playerOrder, [0, 1]);
      expect(plan(index: 19).playerOrder, [19, 18]);
      expect(
        plan(
          index: 18,
          interval: const Duration(milliseconds: 100),
        ).playerOrder,
        [18, 19],
      );
      expect(plan(index: 40).playerOrder, [19, 18]);
      expect(plan(itemCount: 0).playerOrder, isEmpty);
    });
  });

  group('next page', () {
    test('requested when fewer than 3 videos remain', () {
      expect(plan(index: 16).loadMore, isFalse);
      expect(plan(index: 17).loadMore, isTrue);
    });

    test('requested earlier while flinging or on a slow network', () {
      const fast = Duration(milliseconds: 300);
      expect(plan(index: 13, interval: fast).loadMore, isFalse);
      expect(plan(index: 14, interval: fast).loadMore, isTrue);
      expect(plan(index: 14, buffering: true).loadMore, isTrue);
    });

    test('never while offline or after the last page', () {
      expect(plan(index: 19, online: false).loadMore, isFalse);
      expect(plan(index: 19, reachedEnd: true).loadMore, isFalse);
    });
  });
}
