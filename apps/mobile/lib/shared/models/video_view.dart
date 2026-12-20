import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:nova_app/shared/models/user_summary.dart';

part 'video_view.freezed.dart';
part 'video_view.g.dart';

/// Localised video category (`CategoryView`, API contract §2).
@freezed
abstract class CategoryView with _$CategoryView {
  /// Creates a category.
  const factory CategoryView({
    required String id,
    required String slug,
    required String name,
    String? description,
    String? iconUrl,
  }) = _CategoryView;

  /// Decodes the API JSON.
  factory CategoryView.fromJson(Map<String, dynamic> json) =>
      _$CategoryViewFromJson(json);
}

/// A hashtag with its video count (`HashtagView`).
@freezed
abstract class HashtagView with _$HashtagView {
  /// Creates a hashtag.
  const factory HashtagView({
    required String tag,
    @Default(0) int videosCount,
  }) = _HashtagView;

  /// Decodes the API JSON.
  factory HashtagView.fromJson(Map<String, dynamic> json) =>
      _$HashtagViewFromJson(json);
}

/// Audio attribution of a video.
@freezed
abstract class VideoSound with _$VideoSound {
  /// Creates the sound info.
  const factory VideoSound({
    String? title,
    String? artist,
    @Default(true) bool isOriginal,
  }) = _VideoSound;

  /// Decodes the API JSON.
  factory VideoSound.fromJson(Map<String, dynamic> json) =>
      _$VideoSoundFromJson(json);
}

/// Playback sources of a video.
@freezed
abstract class VideoPlayback with _$VideoPlayback {
  /// Creates the playback info.
  const factory VideoPlayback({
    String? hlsUrl,
    String? mp4Url,
    String? thumbnailUrl,
    int? durationMs,
    int? width,
    int? height,
    double? aspectRatio,
  }) = _VideoPlayback;

  /// Decodes the API JSON.
  factory VideoPlayback.fromJson(Map<String, dynamic> json) =>
      _$VideoPlaybackFromJson(json);
}

/// Engagement counters of a video.
@freezed
abstract class VideoStats with _$VideoStats {
  /// Creates the counters.
  const factory VideoStats({
    @Default(0) int views,
    @Default(0) int likes,
    @Default(0) int comments,
    @Default(0) int shares,
    @Default(0) int saves,
  }) = _VideoStats;

  /// Decodes the API JSON.
  factory VideoStats.fromJson(Map<String, dynamic> json) =>
      _$VideoStatsFromJson(json);
}

/// What the signed-in viewer did with a video.
@freezed
abstract class VideoViewerState with _$VideoViewerState {
  /// Creates the viewer flags.
  const factory VideoViewerState({
    @Default(false) bool liked,
    @Default(false) bool saved,
    @Default(false) bool isFollowingAuthor,
    @Default(false) bool isOwner,
  }) = _VideoViewerState;

  /// Decodes the API JSON.
  factory VideoViewerState.fromJson(Map<String, dynamic> json) =>
      _$VideoViewerStateFromJson(json);
}

/// A video as returned by the API (`VideoView`, contract §2).
@freezed
abstract class VideoView with _$VideoView {
  /// Creates a video.
  const factory VideoView({
    required String id,
    required UserSummary author,
    @Default('') String caption,
    String? description,
    @Default(<String>[]) List<String> hashtags,
    CategoryView? category,
    @Default('PUBLIC') String visibility,
    @Default(true) bool allowComments,
    @Default(VideoSound()) VideoSound sound,
    @Default(VideoPlayback()) VideoPlayback playback,
    @Default(VideoStats()) VideoStats stats,
    @Default(VideoViewerState()) VideoViewerState viewer,
    @Default(false) bool isPublished,
    DateTime? publishedAt,
    DateTime? createdAt,
    String? processingStatus,
    String? processingError,
    String? moderationStatus,
  }) = _VideoView;

  const VideoView._();

  /// Decodes the API JSON.
  factory VideoView.fromJson(Map<String, dynamic> json) =>
      _$VideoViewFromJson(json);

  /// Clip length, when known.
  Duration? get duration => playback.durationMs == null
      ? null
      : Duration(milliseconds: playback.durationMs!);
}
