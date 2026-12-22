/// What the feed knows when it decides how much to warm up.
class PrefetchInputs {
  /// Creates the inputs.
  const PrefetchInputs({
    required this.index,
    required this.itemCount,
    this.previousIndex,
    this.sinceLastPageChange,
    this.online = true,
    this.memoryPressure = false,
    this.currentBuffering = false,
    this.bufferAhead,
    this.reachedEnd = false,
  });

  /// Current page.
  final int index;

  /// Videos loaded so far.
  final int itemCount;

  /// Page before the last page change (`null` on the first sync).
  final int? previousIndex;

  /// Time between the last two page changes (`null` when unknown).
  final Duration? sinceLastPageChange;

  /// A network interface is up.
  final bool online;

  /// The OS recently signalled memory pressure.
  final bool memoryPressure;

  /// The current video is stalled waiting for data.
  final bool currentBuffering;

  /// How far the current video is buffered beyond the playhead (`null`
  /// before the player knows).
  final Duration? bufferAhead;

  /// The feed has no further pages.
  final bool reachedEnd;
}

/// Decision of [PrefetchPolicy.plan].
class PrefetchPlan {
  /// Creates a plan.
  const PrefetchPlan({required this.playerOrder, required this.loadMore});

  /// Indices that should hold a player, by priority (index 0 is the current
  /// video, which always plays first; neighbours start once it settled).
  final List<int> playerOrder;

  /// Whether the next feed page should be requested now.
  final bool loadMore;

  @override
  bool operator ==(Object other) =>
      other is PrefetchPlan &&
      other.loadMore == loadMore &&
      other.playerOrder.length == playerOrder.length &&
      Iterable<int>.generate(
        playerOrder.length,
      ).every((i) => other.playerOrder[i] == playerOrder[i]);

  @override
  int get hashCode => Object.hash(loadMore, Object.hashAll(playerOrder));

  @override
  String toString() => 'PrefetchPlan($playerOrder, loadMore: $loadMore)';
}

/// Adaptive prefetching for the vertical feed.
///
/// Pure and deterministic so it is unit-tested without players or network.
/// Rules, in priority order:
///
/// * **Memory pressure** – only the current video keeps a player; every
///   neighbour is released immediately.
/// * **Poor buffer health** (current video stalled or < [healthyBuffer]
///   ahead) – warm only the next video in the scroll direction so the
///   neighbours do not steal bandwidth from what is on screen.
/// * **Fast forward flinging** (page changes faster than [flingInterval]) –
///   warm two videos ahead and none behind: the viewer is unlikely to go
///   back, and the next swipe must start instantly.
/// * **Scrolling backwards** – the previous video first, then the next one.
/// * **Default** – next, then previous.
///
/// The next feed page is requested when fewer than [loadMoreThreshold]
/// videos remain ([fastLoadMoreThreshold] while flinging or while the network
/// is slow, so the slower request still finishes in time). Nothing is
/// requested while offline: the already loaded videos keep the feed usable
/// and the pager retries when connectivity returns.
class PrefetchPolicy {
  /// Creates the policy.
  const PrefetchPolicy({
    this.flingInterval = const Duration(milliseconds: 700),
    this.healthyBuffer = const Duration(seconds: 2),
    this.loadMoreThreshold = 3,
    this.fastLoadMoreThreshold = 6,
  });

  /// Page changes closer together than this count as flinging.
  final Duration flingInterval;

  /// Buffer ahead of the playhead considered healthy.
  final Duration healthyBuffer;

  /// Remaining videos that trigger the next page normally.
  final int loadMoreThreshold;

  /// Remaining videos that trigger the next page while flinging or on a slow
  /// network.
  final int fastLoadMoreThreshold;

  /// Computes the plan for [inputs].
  PrefetchPlan plan(PrefetchInputs inputs) {
    final count = inputs.itemCount;
    if (count == 0) return const PrefetchPlan(playerOrder: [], loadMore: false);
    final i = inputs.index.clamp(0, count - 1);
    final backwards =
        inputs.previousIndex != null && inputs.previousIndex! > i;
    final interval = inputs.sinceLastPageChange;
    final flinging =
        !backwards && interval != null && interval < flingInterval;
    final ahead = inputs.bufferAhead;
    final starving =
        inputs.currentBuffering || (ahead != null && ahead < healthyBuffer);

    final List<int> wanted;
    if (inputs.memoryPressure) {
      wanted = [i];
    } else if (starving) {
      wanted = [i, if (backwards) i - 1 else i + 1];
    } else if (flinging) {
      wanted = [i, i + 1, i + 2];
    } else if (backwards) {
      wanted = [i, i - 1, i + 1];
    } else {
      wanted = [i, i + 1, i - 1];
    }
    final order = wanted.where((j) => j >= 0 && j < count).toList();

    final remaining = count - 1 - i;
    final threshold = flinging || starving
        ? fastLoadMoreThreshold
        : loadMoreThreshold;
    final loadMore =
        inputs.online && !inputs.reachedEnd && remaining < threshold;
    return PrefetchPlan(playerOrder: order, loadMore: loadMore);
  }
}
