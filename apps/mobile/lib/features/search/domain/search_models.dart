import 'package:flutter/foundation.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/shared/models/project_models.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/models/video_view.dart';

/// Result tabs of the unified search (`type=` query parameter).
enum SearchType {
  /// Top results of every kind (no pagination).
  all,

  /// People.
  users,

  /// Videos.
  videos,

  /// Hashtags.
  hashtags,

  /// Categories.
  categories,

  /// Portfolio projects.
  projects,
}

/// Ordering of search results.
enum SearchSort {
  /// Best match first.
  relevance,

  /// Newest first.
  recent,

  /// Most popular first.
  popular,
}

/// Optional narrowing of a search.
@immutable
class SearchFilters {
  /// Creates filters; the default means "no filter".
  const SearchFilters({
    this.sort = SearchSort.relevance,
    this.categoryId,
    this.skill,
    this.verifiedOnly = false,
  });

  /// Result ordering.
  final SearchSort sort;

  /// Restrict to one category.
  final String? categoryId;

  /// Restrict to creators/projects with this skill.
  final String? skill;

  /// Restrict to verified creators.
  final bool verifiedOnly;

  /// Whether any filter differs from the default.
  bool get isActive =>
      sort != SearchSort.relevance ||
      categoryId != null ||
      (skill != null && skill!.isNotEmpty) ||
      verifiedOnly;

  /// Copy with changes; use the `clear*` flags to unset a value.
  SearchFilters copyWith({
    SearchSort? sort,
    String? categoryId,
    bool clearCategory = false,
    String? skill,
    bool clearSkill = false,
    bool? verifiedOnly,
  }) => SearchFilters(
    sort: sort ?? this.sort,
    categoryId: clearCategory ? null : (categoryId ?? this.categoryId),
    skill: clearSkill ? null : (skill ?? this.skill),
    verifiedOnly: verifiedOnly ?? this.verifiedOnly,
  );

  @override
  bool operator ==(Object other) =>
      other is SearchFilters &&
      other.sort == sort &&
      other.categoryId == categoryId &&
      other.skill == skill &&
      other.verifiedOnly == verifiedOnly;

  @override
  int get hashCode => Object.hash(sort, categoryId, skill, verifiedOnly);
}

/// `type=all` response: the top few results of every kind.
@immutable
class SearchOverview {
  /// Creates an overview.
  const SearchOverview({
    this.users = const [],
    this.videos = const [],
    this.hashtags = const [],
    this.categories = const [],
    this.projects = const [],
  });

  /// Decodes the API JSON.
  factory SearchOverview.fromJson(Json json) {
    List<T> list<T>(String key, T Function(Json) parse) =>
        (json[key] as List<Object?>? ?? const [])
            .map((item) => parse(asJsonObject(item)))
            .toList(growable: false);
    return SearchOverview(
      users: list('users', UserSummary.fromJson),
      videos: list('videos', VideoView.fromJson),
      hashtags: list('hashtags', HashtagView.fromJson),
      categories: list('categories', CategoryView.fromJson),
      projects: list('projects', ProjectView.fromJson),
    );
  }

  /// People.
  final List<UserSummary> users;

  /// Videos.
  final List<VideoView> videos;

  /// Hashtags.
  final List<HashtagView> hashtags;

  /// Categories.
  final List<CategoryView> categories;

  /// Projects.
  final List<ProjectView> projects;

  /// No result of any kind.
  bool get isEmpty =>
      users.isEmpty &&
      videos.isEmpty &&
      hashtags.isEmpty &&
      categories.isEmpty &&
      projects.isEmpty;
}

/// Autocomplete payload of `GET /search/suggestions`.
@immutable
class SearchSuggestions {
  /// Creates suggestions.
  const SearchSuggestions({
    this.queries = const [],
    this.users = const [],
    this.hashtags = const [],
  });

  /// Decodes the API JSON.
  factory SearchSuggestions.fromJson(Json json) => SearchSuggestions(
    queries: (json['queries'] as List<Object?>? ?? const [])
        .whereType<String>()
        .toList(growable: false),
    users: (json['users'] as List<Object?>? ?? const [])
        .map((e) => UserSummary.fromJson(asJsonObject(e)))
        .toList(growable: false),
    hashtags: (json['hashtags'] as List<Object?>? ?? const [])
        .map((e) => HashtagView.fromJson(asJsonObject(e)))
        .toList(growable: false),
  );

  /// Completed query strings.
  final List<String> queries;

  /// Matching people.
  final List<UserSummary> users;

  /// Matching hashtags.
  final List<HashtagView> hashtags;

  /// Nothing to suggest.
  bool get isEmpty => queries.isEmpty && users.isEmpty && hashtags.isEmpty;
}

/// A trending query with its popularity.
@immutable
class TrendingQuery {
  /// Creates the entry.
  const TrendingQuery({required this.query, this.count = 0});

  /// The query text.
  final String query;

  /// How often it was searched recently.
  final int count;
}

/// `GET /search/trending`.
@immutable
class TrendingSearches {
  /// Creates the payload.
  const TrendingSearches({this.queries = const [], this.hashtags = const []});

  /// Decodes the API JSON.
  factory TrendingSearches.fromJson(Json json) => TrendingSearches(
    queries: (json['queries'] as List<Object?>? ?? const [])
        .map((e) {
          if (e is String) return TrendingQuery(query: e);
          final map = asJsonObject(e);
          return TrendingQuery(
            query: map['query'] as String,
            count: (map['count'] as num?)?.toInt() ?? 0,
          );
        })
        .toList(growable: false),
    hashtags: (json['hashtags'] as List<Object?>? ?? const [])
        .map((e) => HashtagView.fromJson(asJsonObject(e)))
        .toList(growable: false),
  );

  /// Popular queries.
  final List<TrendingQuery> queries;

  /// Popular hashtags.
  final List<HashtagView> hashtags;
}

/// One remembered query of the signed-in user.
@immutable
class SearchHistoryEntry {
  /// Creates the entry.
  const SearchHistoryEntry({required this.id, required this.query});

  /// Decodes the API JSON.
  factory SearchHistoryEntry.fromJson(Json json) => SearchHistoryEntry(
    id: json['id'] as String,
    query: json['query'] as String,
  );

  /// Entry id (for deletion).
  final String id;

  /// The query text.
  final String query;
}
