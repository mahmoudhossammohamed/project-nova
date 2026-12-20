import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/models/video_view.dart';

part 'discover_models.freezed.dart';
part 'discover_models.g.dart';

/// `GET /discover/overview`.
@freezed
abstract class DiscoverOverview with _$DiscoverOverview {
  /// Creates the overview.
  const factory DiscoverOverview({
    @Default(<CategoryView>[]) List<CategoryView> categories,
    @Default(<HashtagView>[]) List<HashtagView> trendingHashtags,
    @Default(<UserSummary>[]) List<UserSummary> popularCreators,
    @Default(<VideoView>[]) List<VideoView> trendingVideos,
  }) = _DiscoverOverview;

  const DiscoverOverview._();

  /// Decodes the API JSON.
  factory DiscoverOverview.fromJson(Map<String, dynamic> json) =>
      _$DiscoverOverviewFromJson(json);

  /// Nothing to show in any section.
  bool get isEmpty =>
      categories.isEmpty &&
      trendingHashtags.isEmpty &&
      popularCreators.isEmpty &&
      trendingVideos.isEmpty;
}
