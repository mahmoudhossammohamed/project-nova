import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/pagination/paged_notifier.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/search/data/search_repository.dart';
import 'package:nova_app/features/search/domain/search_models.dart';
import 'package:nova_app/shared/models/project_models.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/models/video_view.dart';

/// Delay between the last keystroke and the autocomplete request.
final searchDebounceProvider = Provider<Duration>(
  (ref) => const Duration(milliseconds: 300),
);

/// Identity of one result list: what was asked.
@immutable
class SearchRequest {
  /// Creates a request.
  const SearchRequest({
    required this.query,
    required this.type,
    this.filters = const SearchFilters(),
  });

  /// Submitted query text.
  final String query;

  /// Result kind.
  final SearchType type;

  /// Active filters.
  final SearchFilters filters;

  @override
  bool operator ==(Object other) =>
      other is SearchRequest &&
      other.query == query &&
      other.type == type &&
      other.filters == filters;

  @override
  int get hashCode => Object.hash(query, type, filters);
}

/// UI state of the search screen.
@immutable
class SearchState {
  /// Creates the state.
  const SearchState({
    this.text = '',
    this.submitted,
    this.type = SearchType.all,
    this.filters = const SearchFilters(),
    this.suggestions,
    this.suggestionsFailure,
  });

  /// Current text of the search field.
  final String text;

  /// Query whose results are shown (`null` ⇒ the "before searching" view).
  final String? submitted;

  /// Selected result tab.
  final SearchType type;

  /// Selected filters.
  final SearchFilters filters;

  /// Autocomplete for [text], when available.
  final SearchSuggestions? suggestions;

  /// Why autocomplete failed (non-blocking).
  final AppFailure? suggestionsFailure;

  /// The request whose results should be displayed.
  SearchRequest? get request => submitted == null
      ? null
      : SearchRequest(query: submitted!, type: type, filters: filters);

  /// Copy with changes.
  SearchState copyWith({
    String? text,
    String? submitted,
    bool clearSubmitted = false,
    SearchType? type,
    SearchFilters? filters,
    SearchSuggestions? suggestions,
    bool clearSuggestions = false,
    AppFailure? suggestionsFailure,
    bool clearSuggestionsFailure = false,
  }) => SearchState(
    text: text ?? this.text,
    submitted: clearSubmitted ? null : (submitted ?? this.submitted),
    type: type ?? this.type,
    filters: filters ?? this.filters,
    suggestions: clearSuggestions ? null : (suggestions ?? this.suggestions),
    suggestionsFailure: clearSuggestionsFailure
        ? null
        : (suggestionsFailure ?? this.suggestionsFailure),
  );
}

/// Drives the search field: debounced autocomplete, submit, tabs, filters.
///
/// Out-of-order autocomplete responses are ignored (a later keystroke wins).
class SearchController extends Notifier<SearchState> {
  Timer? _debounce;
  int _generation = 0;

  @override
  SearchState build() {
    ref.onDispose(() => _debounce?.cancel());
    return const SearchState();
  }

  /// Called for every change of the text field.
  void onTextChanged(String text) {
    _debounce?.cancel();
    final trimmed = text.trim();
    final generation = ++_generation;
    // Typing after a search returns to the suggestions view.
    state = state.copyWith(
      text: text,
      clearSubmitted: state.submitted != null,
      clearSuggestions: trimmed.isEmpty,
      clearSuggestionsFailure: true,
    );
    if (trimmed.isEmpty) return;
    _debounce = Timer(ref.read(searchDebounceProvider), () async {
      try {
        final suggestions = await ref
            .read(searchRepositoryProvider)
            .suggestions(trimmed);
        if (!ref.mounted || generation != _generation) return;
        state = state.copyWith(suggestions: suggestions);
      } on AppFailure catch (failure) {
        if (!ref.mounted || generation != _generation) return;
        state = state.copyWith(
          clearSuggestions: true,
          suggestionsFailure: failure,
        );
      }
    });
  }

  /// Runs the search for [query] (keyboard "search", a suggestion, history).
  void submit(String query) {
    final trimmed = query.trim();
    if (trimmed.isEmpty) return;
    _debounce?.cancel();
    _generation++;
    state = state.copyWith(
      text: trimmed,
      submitted: trimmed,
      type: SearchType.all,
      clearSuggestions: true,
      clearSuggestionsFailure: true,
    );
  }

  /// Switches the result tab.
  void selectType(SearchType type) => state = state.copyWith(type: type);

  /// Applies [filters].
  void applyFilters(SearchFilters filters) =>
      state = state.copyWith(filters: filters);

  /// Clears the field and returns to the empty-search view.
  void clear() {
    _debounce?.cancel();
    _generation++;
    state = SearchState(type: state.type, filters: state.filters);
  }
}

/// Search screen state.
final searchControllerProvider =
    NotifierProvider.autoDispose<SearchController, SearchState>(
      SearchController.new,
    );

/// `type=all` results.
final searchOverviewProvider = FutureProvider.autoDispose
    .family<SearchOverview, SearchRequest>(
      (ref, request) => ref
          .watch(searchRepositoryProvider)
          .overview(request.query, request.filters, record: true),
    );

/// Paginated results of one specific type.
class SearchResultsNotifier extends Notifier<PagedState<Object>>
    with PagedLoaderMixin<Object> {
  SearchResultsNotifier(this.arg);
  final SearchRequest arg;

  @override
  PagedState<Object> build() => initPaging(ref);

  @override
  Future<CursorPage<Object>> fetchPage(String? cursor) => ref
      .read(searchRepositoryProvider)
      .page(arg.query, arg.type, arg.filters, cursor: cursor);

  @override
  String idOf(Object item) => switch (item) {
    UserSummary(:final id) => id,
    VideoView(:final id) => id,
    ProjectView(:final id) => id,
    CategoryView(:final id) => id,
    HashtagView(:final tag) => tag,
    _ => item.hashCode.toString(),
  };
}

/// Paged search results per request.
final searchResultsProvider = NotifierProvider.autoDispose
    .family<SearchResultsNotifier, PagedState<Object>, SearchRequest>(
      SearchResultsNotifier.new,
    );

/// Popular queries and hashtags.
final trendingSearchesProvider = FutureProvider.autoDispose<TrendingSearches>(
  (ref) => ref.watch(searchRepositoryProvider).trending(),
);

/// The signed-in user's search history (empty for guests).
class SearchHistoryNotifier extends AsyncNotifier<List<SearchHistoryEntry>> {
  @override
  Future<List<SearchHistoryEntry>> build() async {
    if (ref.watch(currentUserProvider) == null) return const [];
    return ref.read(searchRepositoryProvider).history();
  }

  /// Removes one entry; restores the list when the request fails.
  Future<void> remove(String id) async {
    final before = state.value ?? const [];
    state = AsyncData([
      for (final entry in before)
        if (entry.id != id) entry,
    ]);
    try {
      await ref.read(searchRepositoryProvider).deleteHistoryEntry(id);
    } on AppFailure {
      if (ref.mounted) state = AsyncData(before);
      rethrow;
    }
  }

  /// Removes everything; restores the list when the request fails.
  Future<void> clear() async {
    final before = state.value ?? const [];
    state = const AsyncData([]);
    try {
      await ref.read(searchRepositoryProvider).clearHistory();
    } on AppFailure {
      if (ref.mounted) state = AsyncData(before);
      rethrow;
    }
  }
}

/// History provider.
final searchHistoryProvider =
    AsyncNotifierProvider.autoDispose<
      SearchHistoryNotifier,
      List<SearchHistoryEntry>
    >(SearchHistoryNotifier.new);
