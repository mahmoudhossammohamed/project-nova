import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/features/search/domain/search_models.dart';
import 'package:nova_app/shared/models/project_models.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/models/video_view.dart';

/// REST access to `/search*` (API contract §3.6).
class SearchRepository {
  /// Creates the repository.
  SearchRepository(this._api);

  final ApiClient _api;

  Map<String, Object?> _query(
    String q,
    SearchType type,
    SearchFilters filters, {
    bool record = false,
  }) => {
    'q': q,
    'type': type.name,
    'sort': filters.sort.name,
    'categoryId': filters.categoryId,
    'skill': filters.skill,
    if (filters.verifiedOnly) 'verifiedOnly': true,
    if (record) 'record': true,
  };

  /// `type=all`: the top results of every kind. Only an explicitly submitted
  /// query is recorded in the history ([record]).
  Future<SearchOverview> overview(
    String q,
    SearchFilters filters, {
    bool record = false,
  }) async => SearchOverview.fromJson(
    asJsonObject(
      await _api.get(
        '/search',
        query: _query(q, SearchType.all, filters, record: record),
      ),
    ),
  );

  /// One page of a specific result type.
  Future<CursorPage<Object>> page(
    String q,
    SearchType type,
    SearchFilters filters, {
    String? cursor,
    int limit = 20,
  }) async {
    final body = await _api.get(
      '/search',
      query: {..._query(q, type, filters), 'limit': limit, 'cursor': cursor},
    );
    return CursorPage<Object>.fromJson(
      body,
      (json) => switch (type) {
        SearchType.users => UserSummary.fromJson(json),
        SearchType.hashtags => HashtagView.fromJson(json),
        SearchType.categories => CategoryView.fromJson(json),
        SearchType.projects => ProjectView.fromJson(json),
        SearchType.videos || SearchType.all => VideoView.fromJson(json),
      },
    );
  }

  /// Autocomplete while typing.
  Future<SearchSuggestions> suggestions(String q) async =>
      SearchSuggestions.fromJson(
        asJsonObject(await _api.get('/search/suggestions', query: {'q': q})),
      );

  /// Popular queries and hashtags.
  Future<TrendingSearches> trending() async => TrendingSearches.fromJson(
    asJsonObject(await _api.get('/search/trending', authenticated: false)),
  );

  /// The signed-in user's recent queries.
  Future<List<SearchHistoryEntry>> history() async {
    final body = await _api.get('/search/history');
    final rows = body is Map ? asJsonObject(body)['items'] : body;
    return asJsonList(rows).map(SearchHistoryEntry.fromJson).toList();
  }

  /// Deletes every history entry.
  Future<void> clearHistory() async {
    await _api.delete('/search/history');
  }

  /// Deletes one history entry.
  Future<void> deleteHistoryEntry(String id) async {
    await _api.delete('/search/history/$id');
  }
}

/// The search repository (override in tests).
final searchRepositoryProvider = Provider<SearchRepository>(
  (ref) => SearchRepository(ref.watch(apiClientProvider)),
);
