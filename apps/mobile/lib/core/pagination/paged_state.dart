import 'package:flutter/foundation.dart';
import 'package:nova_app/core/errors/app_failure.dart';

/// What a paged list is currently doing.
enum PagedPhase {
  /// Nothing in flight.
  idle,

  /// The very first page is loading (show skeletons).
  loadingFirst,

  /// Pull-to-refresh in flight (keep showing the old items).
  refreshing,

  /// The next page is loading (show a footer spinner).
  loadingMore,

  /// A saved page is on screen while the first page is fetched behind it.
  revalidating,
}

/// Immutable snapshot of a cursor-paginated list. See `PagedLoaderMixin`.
@immutable
class PagedState<T> {
  /// Creates a state; the default is an empty, not-yet-loaded list.
  const PagedState({
    this.items = const [],
    this.nextCursor,
    this.phase = PagedPhase.idle,
    this.hasLoaded = false,
    this.hasReachedEnd = false,
    this.error,
  });

  /// Items loaded so far (de-duplicated by id, in server order).
  final List<T> items;

  /// Cursor of the next page (`null` when none is known/left).
  final String? nextCursor;

  /// Current activity.
  final PagedPhase phase;

  /// True once a first page (or refresh) succeeded.
  final bool hasLoaded;

  /// True when the server reported no more pages.
  final bool hasReachedEnd;

  /// Last failure; cleared when the next operation starts.
  final AppFailure? error;

  /// First page loading and nothing to show yet.
  bool get isLoadingFirst => phase == PagedPhase.loadingFirst;

  /// Pull-to-refresh running.
  bool get isRefreshing => phase == PagedPhase.refreshing;

  /// Next page loading.
  bool get isLoadingMore => phase == PagedPhase.loadingMore;

  /// The saved page on screen is being refreshed.
  bool get isRevalidating => phase == PagedPhase.revalidating;

  /// Something is in flight.
  bool get isBusy => phase != PagedPhase.idle;

  /// Loaded successfully but there is nothing to show.
  bool get isEmpty => hasLoaded && items.isEmpty && error == null && !isBusy;

  /// The list could not be loaded at all (show a full-screen error).
  bool get hasBlockingError => error != null && items.isEmpty;

  /// A follow-up request failed but items are visible (show a footer retry).
  bool get hasInlineError => error != null && items.isNotEmpty;

  /// Another page can be requested right now.
  bool get canLoadMore =>
      hasLoaded && !hasReachedEnd && nextCursor != null && !isBusy;

  /// Copy with changes; pass `clearError: true` to drop [error].
  PagedState<T> copyWith({
    List<T>? items,
    String? nextCursor,
    bool clearCursor = false,
    PagedPhase? phase,
    bool? hasLoaded,
    bool? hasReachedEnd,
    AppFailure? error,
    bool clearError = false,
  }) => PagedState<T>(
    items: items ?? this.items,
    nextCursor: clearCursor ? null : (nextCursor ?? this.nextCursor),
    phase: phase ?? this.phase,
    hasLoaded: hasLoaded ?? this.hasLoaded,
    hasReachedEnd: hasReachedEnd ?? this.hasReachedEnd,
    error: clearError ? null : (error ?? this.error),
  );
}
