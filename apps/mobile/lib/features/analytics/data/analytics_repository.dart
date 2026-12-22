import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/legacy.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';

int _int(Object? v) => v is num ? v.toInt() : int.tryParse('$v') ?? 0;

/// Totals of `GET /analytics/me/overview`.
class AnalyticsTotals {
  /// Creates totals.
  const AnalyticsTotals({
    this.views = 0,
    this.likes = 0,
    this.comments = 0,
    this.shares = 0,
    this.saves = 0,
    this.followersGained = 0,
    this.engagementRate = 0,
  });

  /// Decodes the API JSON tolerantly.
  factory AnalyticsTotals.fromJson(Map<String, dynamic> j) => AnalyticsTotals(
    views: _int(j['views']),
    likes: _int(j['likes']),
    comments: _int(j['comments']),
    shares: _int(j['shares']),
    saves: _int(j['saves']),
    followersGained: _int(j['followersGained']),
    engagementRate: (j['engagementRate'] as num?)?.toDouble() ?? 0,
  );

  /// Views.
  final int views;

  /// Likes.
  final int likes;

  /// Comments.
  final int comments;

  /// Shares.
  final int shares;

  /// Saves.
  final int saves;

  /// New followers.
  final int followersGained;

  /// 0..1 (or percent when > 1).
  final double engagementRate;
}

/// One day of the series.
class AnalyticsPoint {
  /// Creates a point.
  const AnalyticsPoint({required this.date, this.views = 0, this.likes = 0});

  /// Decodes the API JSON.
  factory AnalyticsPoint.fromJson(Map<String, dynamic> j) => AnalyticsPoint(
    date:
        DateTime.tryParse('${j['date']}') ??
        DateTime.fromMillisecondsSinceEpoch(0),
    views: _int(j['views']),
    likes: _int(j['likes']),
  );

  /// Day.
  final DateTime date;

  /// Views that day.
  final int views;

  /// Likes that day.
  final int likes;
}

/// Overview payload.
class AnalyticsOverview {
  /// Creates an overview.
  const AnalyticsOverview({required this.totals, required this.series});

  /// Decodes the API JSON.
  factory AnalyticsOverview.fromJson(Map<String, dynamic> j) =>
      AnalyticsOverview(
        totals: AnalyticsTotals.fromJson(
          j['totals'] is Map ? asJsonObject(j['totals']) : const {},
        ),
        series: [
          for (final e in (j['series'] as List<Object?>? ?? const []))
            AnalyticsPoint.fromJson(asJsonObject(e)),
        ],
      );

  /// Range totals.
  final AnalyticsTotals totals;

  /// Daily series.
  final List<AnalyticsPoint> series;
}

/// Per-video stats row (shape not fixed by the contract; tolerant).
class VideoAnalytics {
  /// Creates a row.
  const VideoAnalytics({
    required this.id,
    required this.title,
    this.views = 0,
    this.likes = 0,
    this.comments = 0,
    this.shares = 0,
    this.thumbnailUrl,
  });

  /// Decodes either a flat row or `{ video: {...}, stats: {...} }`.
  factory VideoAnalytics.fromJson(Map<String, dynamic> j) {
    final video = j['video'] is Map ? asJsonObject(j['video']) : j;
    final stats = j['stats'] is Map ? asJsonObject(j['stats']) : j;
    final playback = video['playback'] is Map
        ? asJsonObject(video['playback'])
        : const <String, dynamic>{};
    return VideoAnalytics(
      id: '${video['id'] ?? j['videoId']}',
      title: '${video['caption'] ?? video['title'] ?? ''}',
      thumbnailUrl:
          (playback['thumbnailUrl'] ?? video['thumbnailUrl']) as String?,
      views: _int(stats['views'] ?? stats['viewsCount']),
      likes: _int(stats['likes'] ?? stats['likesCount']),
      comments: _int(stats['comments'] ?? stats['commentsCount']),
      shares: _int(stats['shares'] ?? stats['sharesCount']),
    );
  }

  /// Video id.
  final String id;

  /// Caption/title.
  final String title;

  /// Cover.
  final String? thumbnailUrl;

  /// Views.
  final int views;

  /// Likes.
  final int likes;

  /// Comments.
  final int comments;

  /// Shares.
  final int shares;
}

/// Creator analytics API.
class AnalyticsRepository {
  /// Creates the repository.
  AnalyticsRepository(this._api);

  final ApiClient _api;

  /// `GET /analytics/me/overview?range=`.
  Future<AnalyticsOverview> overview(String range) async => parseJson(
    await _api.get('/analytics/me/overview', query: {'range': range}),
    AnalyticsOverview.fromJson,
  );

  /// `GET /analytics/me/videos?sort=` (first page).
  Future<List<VideoAnalytics>> videos(String sort) async {
    final body = await _api.get('/analytics/me/videos', query: {'sort': sort});
    final list = body is List
        ? body
        : (asJsonObject(body)['items'] as List?) ?? [];
    return [for (final e in list) VideoAnalytics.fromJson(asJsonObject(e))];
  }
}

/// The analytics repository (override in tests).
final analyticsRepositoryProvider = Provider<AnalyticsRepository>(
  (ref) => AnalyticsRepository(ref.watch(apiClientProvider)),
);

/// Selected range (`7d`, `28d`, `90d`).
final analyticsRangeProvider = StateProvider.autoDispose<String>(
  (ref) => '28d',
);

/// Selected per-video sort.
final analyticsSortProvider = StateProvider.autoDispose<String>(
  (ref) => 'views',
);

/// Overview for the selected range.
final analyticsOverviewProvider = FutureProvider.autoDispose<AnalyticsOverview>(
  (ref) => ref
      .watch(analyticsRepositoryProvider)
      .overview(ref.watch(analyticsRangeProvider)),
);

/// Per-video list for the selected sort.
final analyticsVideosProvider =
    FutureProvider.autoDispose<List<VideoAnalytics>>(
      (ref) => ref
          .watch(analyticsRepositoryProvider)
          .videos(ref.watch(analyticsSortProvider)),
    );
