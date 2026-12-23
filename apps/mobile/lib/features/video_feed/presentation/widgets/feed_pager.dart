import 'dart:async';

import 'package:flutter/scheduler.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/analytics/event_tracker.dart';
import 'package:nova_app/core/connectivity/connectivity_service.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/core/performance/app_timings.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/chat/presentation/share/share_to_chat_sheet.dart';
import 'package:nova_app/features/comments/presentation/widgets/comments_sheet.dart';
import 'package:nova_app/features/video_feed/playback/prefetch_policy.dart';
import 'package:nova_app/features/video_feed/playback/video_controller_pool.dart';
import 'package:nova_app/features/video_feed/playback/view_tracker.dart';
import 'package:nova_app/features/video_feed/presentation/controllers/feed_controller.dart';
import 'package:nova_app/features/video_feed/presentation/controllers/playback_providers.dart';
import 'package:nova_app/features/video_feed/presentation/widgets/feed_item.dart';
import 'package:nova_app/shared/models/video_upload_models.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/share/share_flow.dart';
import 'package:nova_app/shared/video/feed_source.dart';
import 'package:nova_app/shared/video/player_handle.dart';
import 'package:nova_app/shared/video/video_repository.dart';
import 'package:nova_app/shared/widgets/report_sheet.dart';

/// Vertical, full-screen pager of one feed.
///
/// Owns the playback window: only the current video and its neighbours get a
/// player (see `VideoControllerPool`), playback pauses when the page is
/// hidden (tab switch, covered route, app in background) and watch time is
/// reported when the viewer moves on.
class FeedPager extends ConsumerStatefulWidget {
  /// Creates the pager of [source].
  const FeedPager({
    required this.source,
    super.key,
    this.topInset = 0,
    this.activePath = AppRoutes.home,
    this.initialVideoId,
  });

  /// List to show: a Home feed (`FeedKind`), a grid's videos or one video.
  final FeedSource source;

  /// Location the pager lives at; playback pauses while another route is on
  /// top of it.
  final String activePath;

  /// Video to open at (grid taps); defaults to the remembered position.
  final String? initialVideoId;

  /// Space the overlay tabs occupy at the top.
  final double topInset;

  @override
  ConsumerState<FeedPager> createState() => _FeedPagerState();
}

class _FeedPagerState extends ConsumerState<FeedPager>
    with WidgetsBindingObserver {
  static const PrefetchPolicy _policy = PrefetchPolicy();

  /// How long neighbours stay released after an OS memory warning.
  static const Duration _memoryPressureHold = Duration(seconds: 30);

  /// Buffer-health hysteresis: below [_lowBuffer] ahead the current video is
  /// "starving" until it is again [_recoveredBuffer] ahead.
  static const Duration _lowBuffer = Duration(seconds: 2);
  static const Duration _recoveredBuffer = Duration(seconds: 4);

  late final VideoControllerPool _pool = ref.read(videoPoolProvider);
  late final ViewReporter _reporter;
  late final EventTracker _events = ref.read(eventTrackerProvider);
  late final AppTimings _timings = ref.read(appTimingsProvider);
  late final PageController _controller;
  late int _index;
  bool _userPaused = false;
  bool _appResumed = true;
  bool _tickerOn = true;
  bool _routeOn = true;
  bool _wasActive = true;
  GoRouter? _router;
  ViewTracker? _tracker;
  PooledPlayer? _watched;
  PlayerSnapshot _lastSnapshot = PlayerSnapshot.idle;

  /// Videos whose links were fetched again (once each, until retried).
  final Set<String> _linksTried = {};

  // Adaptive prefetch inputs.
  int? _previousIndex;
  DateTime? _lastPageChangeAt;
  Duration? _pageInterval;
  DateTime? _memoryPressureAt;
  bool _starving = false;

  // Playback-quality events of the current video.
  final Stopwatch _sinceShown = Stopwatch();
  String? _impressionFor;
  bool _startSent = false;
  bool _errorSent = false;
  int _loops = 0;
  Duration _carriedWatch = Duration.zero;
  bool _carriedCompleted = false;

  FeedSource get _kind => widget.source;
  List<VideoView> get _items => ref.read(feedProvider(_kind)).items;
  bool get _active => _appResumed && _tickerOn && _routeOn;
  String? get _currentId => _index < _items.length ? _items[_index].id : null;

  @override
  void initState() {
    super.initState();
    // Read now: dispose reports the last view, when ref can no longer be used.
    _reporter = ref.read(viewReporterProvider);
    final start = widget.initialVideoId;
    final startIndex = start == null
        ? -1
        : _items.indexWhere((video) => video.id == start);
    _index = startIndex >= 0
        ? startIndex
        : ref.read(feedPositionProvider(_kind));
    _controller = PageController(initialPage: _index);
    WidgetsBinding.instance.addObserver(this);
    SchedulerBinding.instance.addPostFrameCallback((_) {
      if (mounted) _syncWindow();
    });
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final ticker = TickerMode.valuesOf(context).enabled;
    final router = GoRouter.maybeOf(context);
    if (router != _router) {
      _router?.routerDelegate.removeListener(_onRoute);
      _router = router;
      router?.routerDelegate.addListener(_onRoute);
    }
    final route = _computeRouteOn();
    if (ticker != _tickerOn || route != _routeOn) {
      _tickerOn = ticker;
      _routeOn = route;
      _applyActive();
    }
  }

  bool _computeRouteOn() {
    final router = _router;
    if (router == null) return true;
    return router.routerDelegate.currentConfiguration.uri.path ==
        widget.activePath;
  }

  void _onRoute() {
    final route = _computeRouteOn();
    if (route == _routeOn) return;
    _routeOn = route;
    _applyActive();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final resumed = state == AppLifecycleState.resumed;
    if (resumed == _appResumed) return;
    _appResumed = resumed;
    _applyActive();
    if (!resumed) unawaited(_events.flush());
  }

  @override
  void didHaveMemoryPressure() {
    _memoryPressureAt = DateTime.now();
    _syncWindow();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _router?.routerDelegate.removeListener(_onRoute);
    _watched?.removeListener(_onPlayerTick);
    final tracker = _tracker;
    if (tracker != null) {
      _emitExit(tracker);
      unawaited(_reporter.report(tracker));
    }
    _controller.dispose();
    super.dispose();
  }

  // ---- playback window -------------------------------------------------------

  bool get _memoryPressure {
    final at = _memoryPressureAt;
    return at != null && DateTime.now().difference(at) < _memoryPressureHold;
  }

  PrefetchPlan _plan() {
    final state = ref.read(feedProvider(_kind));
    return _policy.plan(
      PrefetchInputs(
        index: _index,
        itemCount: state.items.length,
        previousIndex: _previousIndex,
        sinceLastPageChange: _pageInterval,
        online: ref.read(isOnlineProvider).value ?? true,
        memoryPressure: _memoryPressure,
        currentBuffering: _starving,
        reachedEnd: state.hasReachedEnd,
      ),
    );
  }

  void _syncWindow() {
    final items = _items;
    if (items.isEmpty) {
      _pool.updateWindow(const []);
      _attach(null);
      return;
    }
    _index = _index.clamp(0, items.length - 1);
    final order = _plan().playerOrder
        .map((i) => items[i])
        .where((v) => v.playback.isPlayable)
        .map(_requestFor)
        .toList();
    _pool.updateWindow(order);
    _attach(_pool[items[_index].id]);
    _ensureTracker();
    _applyActive();
    // Home feed videos are all playable, unless saved without their links.
    if (_kind is FeedKind &&
        !items[_index].playback.isPlayable &&
        !ref.read(feedProvider(_kind)).isRevalidating) {
      _refreshLinks(items[_index].id);
    }
    if (mounted) setState(() {});
  }

  /// Saved or expired links: ask for the video again, once per video.
  void _refreshLinks(String id) {
    if (!_linksTried.add(id)) return;
    unawaited(
      _notifier.refreshVideo(id).then((refreshed) {
        // Offline: try again when the window next changes.
        if (!refreshed) _linksTried.remove(id);
      }),
    );
  }

  /// Retry, with fresh links in case the old ones expired.
  Future<void> _retryPlayback(String id) async {
    _linksTried.add(id);
    await _notifier.refreshVideo(id);
    if (!mounted) return;
    _syncWindow(); // new links replace the failed player
    if (_pool[id]?.value.hasError ?? false) await _pool.retry(id);
  }

  void _maybeLoadMore() {
    final state = ref.read(feedProvider(_kind));
    if (state.isLoadingMore || state.hasInlineError) return;
    if (_plan().loadMore) {
      unawaited(ref.read(feedProvider(_kind).notifier).loadMore());
    }
  }

  PoolRequest _requestFor(VideoView video) {
    final playback = video.playback;
    return PoolRequest(
      id: video.id,
      sources: [
        if (playback.hlsUrl != null)
          PlayerSource.network(playback.hlsUrl!, isHls: true),
        if (playback.mp4Url != null) PlayerSource.network(playback.mp4Url!),
      ],
    );
  }

  void _attach(PooledPlayer? player) {
    if (identical(player, _watched)) return;
    _watched?.removeListener(_onPlayerTick);
    _watched = player;
    _lastSnapshot = player?.value ?? PlayerSnapshot.idle;
    player?.addListener(_onPlayerTick);
    _onPlayerTick();
  }

  void _onPlayerTick() {
    final player = _watched;
    final tracker = _tracker;
    if (player == null || tracker == null) return;
    final snap = player.value;
    if (snap.hasError) _refreshLinks(player.id);
    if (snap.isInitialized && !snap.hasError && snap.position > Duration.zero) {
      _timings.firstFrame(player.id);
    }
    final length = snap.duration;
    if (length > Duration.zero &&
        _lastSnapshot.position > length * 0.8 &&
        snap.position < _lastSnapshot.position - length * 0.5) {
      tracker.looped();
      _loops++;
      _events.track(
        ClientEventType.videoReplay,
        videoId: tracker.videoId,
        properties: {'loop': _loops, 'surface': _surface},
      );
    }
    _lastSnapshot = snap;
    if (snap.isPlaying && _active) {
      tracker.play();
    } else {
      tracker.pause();
    }
    _trackPlaybackQuality(tracker.videoId, snap);
    final starving = _isStarving(snap);
    if (starving != _starving) {
      _starving = starving;
      // Buffer health changed: widen or narrow the prefetch window.
      _syncWindow();
    }
  }

  /// Hysteresis on buffer health so the window does not flap.
  bool _isStarving(PlayerSnapshot snap) {
    if (!snap.isInitialized || snap.hasError) return false;
    if (snap.isBuffering) return true;
    if (snap.duration > Duration.zero && snap.buffered >= snap.duration) {
      return false;
    }
    final ahead = snap.buffered - snap.position;
    return _starving ? ahead < _recoveredBuffer : ahead < _lowBuffer;
  }

  String get _surface => switch (_kind) {
    FeedKind.forYou => 'for_you',
    FeedKind.following => 'following',
    FeedKind.latest => 'latest',
    SingleVideoSource() => 'deep_link',
    _ => 'list',
  };

  /// Impression once the video is actually on screen and active.
  void _maybeImpression() {
    final id = _tracker?.videoId;
    if (id == null || !_active || _impressionFor == id) return;
    _impressionFor = id;
    _startSent = false;
    _errorSent = false;
    _loops = 0;
    _sinceShown
      ..reset()
      ..start();
    _events.track(
      ClientEventType.videoImpression,
      videoId: id,
      properties: {'surface': _surface, 'position': _index},
    );
  }

  void _trackPlaybackQuality(String id, PlayerSnapshot snap) {
    if (_impressionFor != id) return;
    if (!_startSent && snap.isPlaying) {
      _startSent = true;
      _events.track(
        ClientEventType.videoViewStart,
        videoId: id,
        properties: {
          'startupMs': _sinceShown.elapsedMilliseconds,
          'surface': _surface,
        },
      );
    }
    if (!_errorSent && snap.hasError) {
      _errorSent = true;
      _events.track(
        ClientEventType.playbackError,
        videoId: id,
        properties: {
          'code': _startSent ? 'playback_failed' : 'startup_failed',
          'fatal': true,
          if (!_startSent) 'startupMs': _sinceShown.elapsedMilliseconds,
          'surface': _surface,
        },
      );
    }
  }

  /// Completion or skip of the video being left.
  void _emitExit(ViewTracker tracker) {
    final watched = _carriedWatch + tracker.watched;
    final completed = _carriedCompleted || tracker.completed;
    _carriedWatch = Duration.zero;
    _carriedCompleted = false;
    if (_impressionFor != tracker.videoId) return;
    _impressionFor = null;
    if (!_startSent) return;
    final length = tracker.videoLength;
    _events.track(
      completed ? ClientEventType.videoCompleted : ClientEventType.videoSkipped,
      videoId: tracker.videoId,
      properties: {
        'watchedMs': watched.inMilliseconds,
        if (length != null && length > Duration.zero)
          'durationMs': length.inMilliseconds,
        'surface': _surface,
      },
    );
  }

  void _ensureTracker() {
    final id = _currentId;
    if (id == null) return;
    if (_tracker?.videoId == id) return;
    _flushTracker(startNew: false);
    final video = _items[_index];
    _tracker = ViewTracker(id, videoLength: video.duration);
    _maybeImpression();
    _onPlayerTick();
  }

  void _flushTracker({required bool startNew}) {
    final tracker = _tracker;
    _tracker = null;
    if (tracker != null) {
      if (startNew) {
        // Same video continues (app paused): carry its watch time over.
        _carriedWatch += tracker.watched;
        _carriedCompleted = _carriedCompleted || tracker.completed;
      } else {
        _emitExit(tracker);
      }
      unawaited(_reporter.report(tracker));
    }
    if (startNew) {
      final id = _currentId;
      if (id != null) {
        _tracker = ViewTracker(id, videoLength: _items[_index].duration);
      }
    }
  }

  void _applyActive() {
    if (_items.isEmpty) return;
    if (_active) {
      if (!_wasActive) {
        // Another viewer may have replaced the shared player window.
        _wasActive = true;
        _syncWindow();
        return;
      }
      _maybeImpression();
      _pool.playOnly(_userPaused ? null : _currentId);
    } else {
      _wasActive = false;
      _pool.pauseAll();
      if (_tracker != null && _tracker!.shouldReport) {
        _flushTracker(startNew: true);
      }
    }
    _onPlayerTick();
  }

  void _onPageChanged(int page) {
    if (page >= _items.length) return;
    if (page != _index) _timings.swiped(_items[page].id);
    final now = DateTime.now();
    final last = _lastPageChangeAt;
    _pageInterval = last == null ? null : now.difference(last);
    _lastPageChangeAt = now;
    _previousIndex = _index;
    _flushTracker(startNew: false);
    setState(() {
      _index = page;
      _userPaused = false;
    });
    ref.read(feedPositionProvider(_kind).notifier).state = page;
    _syncWindow();
    _maybeLoadMore();
  }

  void _onFeedChanged(PagedState<VideoView>? prev, PagedState<VideoView> next) {
    final refreshed =
        prev != null &&
        prev.isRefreshing &&
        !next.isRefreshing &&
        next.items.isNotEmpty &&
        (prev.items.isEmpty || prev.items.first.id != next.items.first.id);
    if (refreshed) {
      _index = 0;
      ref.read(feedPositionProvider(_kind).notifier).state = 0;
      if (_controller.hasClients) _controller.jumpToPage(0);
      _flushTracker(startNew: false);
    }
    _syncWindow();
  }

  // ---- actions ---------------------------------------------------------------

  void _failure(AppFailure? failure) {
    if (failure != null && mounted) NovaSnack.failure(context, failure);
  }

  FeedNotifier get _notifier => ref.read(feedProvider(_kind).notifier);

  Future<void> _share(VideoView video) => showShareFlow(
    context,
    ref,
    entity: ShareVideo(video.id),
    onSharesCounted: (shares) {
      if (mounted) _notifier.setShares(video.id, shares);
    },
  );

  Future<void> _more(VideoView video) async {
    final l10n = context.l10n;
    final choice = await showNovaBottomSheet<_MoreAction>(
      context: context,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.not_interested_rounded),
              title: Text(l10n.feedNotInterested),
              minTileHeight: NovaSizes.minTapTarget,
              onTap: () =>
                  Navigator.of(sheetContext).pop(_MoreAction.notInterested),
            ),
            ListTile(
              leading: const Icon(Icons.flag_outlined),
              title: Text(l10n.feedReportVideo),
              minTileHeight: NovaSizes.minTapTarget,
              onTap: () => Navigator.of(sheetContext).pop(_MoreAction.report),
            ),
          ],
        ),
      ),
    );
    if (!mounted) return;
    switch (choice) {
      case _MoreAction.notInterested:
        final failure = await _notifier.notInterested(video.id);
        if (!mounted) return;
        if (failure != null) {
          NovaSnack.failure(context, failure);
        } else {
          NovaSnack.success(context, l10n.feedNotInterestedDone);
        }
      case _MoreAction.report:
        await _report(video);
      case null:
        return;
    }
  }

  Future<void> _report(VideoView video) async {
    final l10n = context.l10n;
    // Read before the sheet: the pager may be gone by the time it submits.
    final repository = ref.read(videoRepositoryProvider);
    final sent = await showReportSheet(
      context,
      title: l10n.reportVideoTitle,
      onSubmit: (reason, details) async {
        try {
          await repository.report(
            video.id,
            reason,
            details: details?.trim().isEmpty ?? true ? null : details!.trim(),
          );
          return null;
        } on AppFailure catch (failure) {
          return failure;
        }
      },
    );
    if (sent && mounted) NovaSnack.success(context, l10n.reportThanks);
  }

  void _togglePlay() {
    setState(() => _userPaused = !_userPaused);
    _applyActive();
  }

  FeedItemActions _actionsFor(VideoView video) => FeedItemActions(
    onTogglePlay: _togglePlay,
    onToggleMute: ref.read(feedMutedProvider.notifier).toggle,
    onLike: () async => _failure(await _notifier.toggleLike(video.id)),
    onSave: () async => _failure(await _notifier.toggleSave(video.id)),
    onFollow: () async => _failure(await _notifier.toggleFollow(video.id)),
    onShare: () => unawaited(_share(video)),
    onComment: () => unawaited(
      showCommentsSheet(
        context,
        videoId: video.id,
        commentCount: video.stats.comments,
        allowComments: video.allowComments,
        onCountDelta: (delta) => _notifier.adjustCommentCount(video.id, delta),
      ),
    ),
    onCreator: () =>
        unawaited(context.push<void>(AppRoutes.user(video.author.username))),
    onHashtag: (tag) => unawaited(context.push<void>(AppRoutes.hashtag(tag))),
    onMore: video.viewer.isOwner ? null : () => unawaited(_more(video)),
    onRetry: () => unawaited(_retryPlayback(video.id)),
    onSeekEnd: (position) => unawaited(_pool[video.id]?.seekTo(position)),
  );

  // ---- build -----------------------------------------------------------------

  @override
  Widget build(BuildContext context) {
    ref
      ..listen(feedProvider(_kind), _onFeedChanged)
      ..listen(isOnlineProvider, (previous, next) {
        // Back online: retry what failed and top the window up again.
        if (previous?.value == false && next.value == true) {
          _linksTried.clear();
          _pool.retryFailed();
          if (_notifier.revalidationFailed) unawaited(_notifier.retry());
          _maybeLoadMore();
        }
      });
    final state = ref.watch(feedProvider(_kind));
    final muted = ref.watch(feedMutedProvider);
    final notifier = ref.read(feedProvider(_kind).notifier);
    final l10n = context.l10n;

    if (state.items.isEmpty) {
      return _StateBackdrop(
        topInset: widget.topInset,
        onRefresh: notifier.refresh,
        child: state.hasBlockingError
            ? ErrorState(failure: state.error!, onRetry: notifier.retry)
            : state.isEmpty
            ? EmptyState(
                icon: Icons.play_circle_outline_rounded,
                title: _kind == FeedKind.following
                    ? l10n.feedEmptyFollowingTitle
                    : l10n.feedEmptyTitle,
                message: _kind == FeedKind.following
                    ? l10n.feedEmptyFollowingBody
                    : l10n.feedEmptyBody,
                actionLabel: l10n.feedRefresh,
                onAction: notifier.refresh,
              )
            : const NovaSkeletonList(),
      );
    }

    final hasFooter =
        state.hasReachedEnd || state.isLoadingMore || state.hasInlineError;
    final count = state.items.length + (hasFooter ? 1 : 0);
    return RefreshIndicator(
      edgeOffset: widget.topInset,
      onRefresh: notifier.refresh,
      child: PageView.builder(
        controller: _controller,
        scrollDirection: Axis.vertical,
        physics: const ClampingScrollPhysics(),
        itemCount: count,
        onPageChanged: _onPageChanged,
        itemBuilder: (context, i) {
          if (i >= state.items.length) {
            return _FeedFooter(
              state: state,
              onRetry: notifier.retry,
              onRefresh: notifier.refresh,
            );
          }
          final video = state.items[i];
          return FeedItem(
            key: ValueKey(video.id),
            video: video,
            player: _pool[video.id],
            muted: muted,
            userPaused: i == _index && _userPaused,
            topInset: widget.topInset,
            actions: _actionsFor(video),
          );
        },
      ),
    );
  }
}

enum _MoreAction { notInterested, report }

class _StateBackdrop extends StatelessWidget {
  const _StateBackdrop({
    required this.topInset,
    required this.onRefresh,
    required this.child,
  });

  final double topInset;
  final Future<void> Function() onRefresh;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: Theme.of(context).colorScheme.surface,
      child: RefreshIndicator(
        edgeOffset: topInset,
        onRefresh: onRefresh,
        child: LayoutBuilder(
          builder: (context, constraints) => SingleChildScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: EdgeInsets.only(top: topInset),
            child: SizedBox(
              height: (constraints.maxHeight - topInset).clamp(
                0,
                double.infinity,
              ),
              child: child,
            ),
          ),
        ),
      ),
    );
  }
}

class _FeedFooter extends StatelessWidget {
  const _FeedFooter({
    required this.state,
    required this.onRetry,
    required this.onRefresh,
  });

  final PagedState<VideoView> state;
  final Future<void> Function() onRetry;
  final Future<void> Function() onRefresh;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return ColoredBox(
      color: Theme.of(context).colorScheme.surface,
      child: Center(
        child: state.hasInlineError
            ? ErrorState(failure: state.error!, onRetry: onRetry)
            : state.isLoadingMore
            ? Semantics(
                label: l10n.feedLoadingMore,
                child: const CircularProgressIndicator(),
              )
            : EmptyState(
                icon: Icons.check_circle_outline_rounded,
                title: l10n.feedEndTitle,
                message: l10n.feedEndBody,
                actionLabel: l10n.feedRefresh,
                onAction: onRefresh,
              ),
      ),
    );
  }
}
