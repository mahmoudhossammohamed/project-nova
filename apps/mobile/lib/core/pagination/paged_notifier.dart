import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/pagination/paged_state.dart';

enum _FailedOperation { first, more, refresh, revalidate }

/// Cursor-pagination engine shared by every list in the app.
///
/// Provides `loadFirstPage`, `loadMore` (with de-duplication), `refresh`
/// (pull-to-refresh) and `retry`, plus optimistic-update helpers
/// ([updateItem], [removeWhere], [prepend]). Stale responses (a refresh
/// overtaking a `loadMore`, or provider disposal) are discarded.
///
/// Use [PagedNotifier] for plain providers. For `family`/`autoDispose`
/// variants mix it into the matching Riverpod base class and call
/// `initPaging(ref)` from `build`:
///
/// ```dart
/// class UserVideos extends Notifier<PagedState<VideoView>>
///     with PagedLoaderMixin<VideoView> {
///   UserVideos(this.userId);
///   final String userId;
///
///   @override
///   PagedState<VideoView> build() => initPaging(ref);
///   ...
/// }
/// ```
mixin PagedLoaderMixin<T> on Notifier<PagedState<T>> {
  /// Fetches one page; `cursor == null` ⇒ first page. Throw an [AppFailure]
  /// (the API client already does) to report errors.
  Future<CursorPage<T>> fetchPage(String? cursor);

  /// Stable identity of [item] (used for de-duplication and updates).
  String idOf(T item);

  int _epoch = 0;
  _FailedOperation? _failed;
  List<T> Function(List<T> shown, List<T> fresh)? _merge;

  /// The last [revalidate] failed; [retry] repeats it.
  bool get revalidationFailed => _failed == _FailedOperation.revalidate;

  /// Resets bookkeeping and (optionally) schedules the first page load.
  /// Call from `build` (passing the notifier's `ref`) and return the result.
  PagedState<T> initPaging(Ref ref, {bool autoLoad = true}) {
    _failed = null;
    _epoch++;
    if (autoLoad) {
      unawaited(
        Future<void>.microtask(() {
          if (ref.mounted) return loadFirstPage();
        }),
      );
    }
    return PagedState<T>();
  }

  bool _isStale(int epoch) => !ref.mounted || epoch != _epoch;

  /// Loads the first page. No-op while something is already in flight.
  Future<void> loadFirstPage() async {
    if (state.isBusy) return;
    final epoch = ++_epoch;
    state = state.copyWith(phase: PagedPhase.loadingFirst, clearError: true);
    try {
      final page = await fetchPage(null);
      if (_isStale(epoch)) return;
      _failed = null;
      state = PagedState<T>(
        items: _dedupe(const [], page.items),
        nextCursor: page.nextCursor,
        hasLoaded: true,
        hasReachedEnd: page.nextCursor == null,
      );
    } on AppFailure catch (failure) {
      if (_isStale(epoch)) return;
      _failed = _FailedOperation.first;
      state = state.copyWith(phase: PagedPhase.idle, error: failure);
    }
  }

  /// Appends the next page, skipping items that are already present.
  Future<void> loadMore() async {
    if (!state.canLoadMore) return;
    final epoch = _epoch;
    final cursor = state.nextCursor;
    state = state.copyWith(phase: PagedPhase.loadingMore, clearError: true);
    try {
      final page = await fetchPage(cursor);
      if (_isStale(epoch)) return;
      _failed = null;
      state = state.copyWith(
        items: _dedupe(state.items, page.items),
        nextCursor: page.nextCursor,
        clearCursor: page.nextCursor == null,
        hasReachedEnd: page.nextCursor == null,
        phase: PagedPhase.idle,
      );
    } on AppFailure catch (failure) {
      if (_isStale(epoch)) return;
      _failed = _FailedOperation.more;
      state = state.copyWith(phase: PagedPhase.idle, error: failure);
    }
  }

  /// Reloads from the first page, keeping the current items on screen until
  /// the new ones arrive. The returned future completes when done (feed it to
  /// `RefreshIndicator.onRefresh`).
  Future<void> refresh() async {
    if (state.isRefreshing) return;
    final epoch = ++_epoch;
    state = state.copyWith(phase: PagedPhase.refreshing, clearError: true);
    try {
      final page = await fetchPage(null);
      if (_isStale(epoch)) return;
      _failed = null;
      state = PagedState<T>(
        items: _dedupe(const [], page.items),
        nextCursor: page.nextCursor,
        hasLoaded: true,
        hasReachedEnd: page.nextCursor == null,
      );
    } on AppFailure catch (failure) {
      if (_isStale(epoch)) return;
      _failed = _FailedOperation.refresh;
      state = state.copyWith(phase: PagedPhase.idle, error: failure);
    }
  }

  /// Fetches the first page behind items already on screen (a saved page) and
  /// lets [merge] combine the two, so what is being watched stays put.
  Future<void> revalidate(
    List<T> Function(List<T> shown, List<T> fresh) merge,
  ) async {
    if (state.isBusy) return;
    final epoch = ++_epoch;
    _merge = merge;
    state = state.copyWith(phase: PagedPhase.revalidating, clearError: true);
    try {
      final page = await fetchPage(null);
      if (_isStale(epoch)) return;
      _failed = null;
      state = PagedState<T>(
        items: _dedupe(const [], merge(state.items, page.items)),
        nextCursor: page.nextCursor,
        hasLoaded: true,
        hasReachedEnd: page.nextCursor == null,
      );
    } on AppFailure catch (failure) {
      if (_isStale(epoch)) return;
      _failed = _FailedOperation.revalidate;
      state = state.copyWith(phase: PagedPhase.idle, error: failure);
    }
  }

  /// Repeats whichever operation failed last.
  Future<void> retry() {
    return switch (_failed) {
      _FailedOperation.more => loadMore(),
      _FailedOperation.refresh => refresh(),
      _FailedOperation.revalidate => revalidate(_merge!),
      _FailedOperation.first || null => loadFirstPage(),
    };
  }

  /// Replaces the item with [id] by `transform(item)` (optimistic updates).
  void updateItem(String id, T Function(T item) transform) {
    state = state.copyWith(
      items: [
        for (final item in state.items)
          if (idOf(item) == id) transform(item) else item,
      ],
    );
  }

  /// Removes every item matching [test] (optimistic delete).
  void removeWhere(bool Function(T item) test) {
    state = state.copyWith(items: state.items.where((i) => !test(i)).toList());
  }

  /// Inserts [item] at the top unless an item with the same id exists.
  void prepend(T item) {
    final id = idOf(item);
    if (state.items.any((existing) => idOf(existing) == id)) return;
    state = state.copyWith(items: [item, ...state.items]);
  }

  List<T> _dedupe(List<T> existing, List<T> incoming) {
    final seen = existing.map(idOf).toSet();
    return [
      ...existing,
      for (final item in incoming)
        if (seen.add(idOf(item))) item,
    ];
  }
}

/// Base class for a list provider backed by a cursor-paginated endpoint.
///
/// ```dart
/// class FollowersNotifier extends PagedNotifier<UserSummary> {
///   @override
///   Future<CursorPage<UserSummary>> fetchPage(String? cursor) =>
///       ref.read(socialRepositoryProvider).followers(cursor: cursor);
///   @override
///   String idOf(UserSummary item) => item.id;
/// }
/// final followersProvider =
///     NotifierProvider<FollowersNotifier, PagedState<UserSummary>>(
///       FollowersNotifier.new);
/// ```
abstract class PagedNotifier<T> extends Notifier<PagedState<T>>
    with PagedLoaderMixin<T> {
  /// Load the first page automatically when the provider is first read.
  bool get autoLoad => true;

  @override
  PagedState<T> build() => initPaging(ref, autoLoad: autoLoad);
}
