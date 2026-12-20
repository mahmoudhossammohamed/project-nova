import 'package:flutter/foundation.dart';
import 'package:nova_app/shared/lists/paged_endpoints.dart';

/// Identity of a vertical video list shown by the full-screen viewer
/// (`FeedPager`): one of the Home feeds (`FeedKind`), the list behind a grid
/// ([VideoListSource]) or one video ([SingleVideoSource]). It keys
/// `feedProvider`, so every viewer shares one implementation.
abstract interface class FeedSource {}

/// The videos of a grid (category, hashtag, trending, …) opened at
/// [startVideoId]. The viewer starts from the grid's already loaded items.
@immutable
class VideoListSource implements FeedSource {
  /// Creates the source.
  const VideoListSource(this.endpoint, {this.startVideoId});

  /// List the grid shows.
  final PagedEndpoint endpoint;

  /// Video the viewer opens at.
  final String? startVideoId;

  @override
  bool operator ==(Object other) =>
      other is VideoListSource &&
      other.endpoint == endpoint &&
      other.startVideoId == startVideoId;

  @override
  int get hashCode => Object.hash(endpoint, startVideoId);
}

/// A single video (deep link `/v/:id`, shared links).
@immutable
class SingleVideoSource implements FeedSource {
  /// Creates the source.
  const SingleVideoSource(this.videoId);

  /// Video id.
  final String videoId;

  @override
  bool operator ==(Object other) =>
      other is SingleVideoSource && other.videoId == videoId;

  @override
  int get hashCode => videoId.hashCode;
}
