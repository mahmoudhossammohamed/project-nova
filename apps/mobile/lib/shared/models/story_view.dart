import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:nova_app/shared/models/user_summary.dart';

part 'story_view.freezed.dart';
part 'story_view.g.dart';

/// Media kind of a story.
@JsonEnum(alwaysCreate: true)
enum StoryMediaType {
  /// Still image (shown for a fixed duration).
  @JsonValue('IMAGE')
  image,

  /// Short video (shown for its duration).
  @JsonValue('VIDEO')
  video,
}

/// Who may see a story (`Visibility` of the Prisma schema).
@JsonEnum(alwaysCreate: true)
enum StoryVisibility {
  /// Everyone who can see my profile.
  @JsonValue('PUBLIC')
  public,

  /// Only followers.
  @JsonValue('FOLLOWERS')
  followers,

  /// Only me (archive).
  @JsonValue('PRIVATE')
  private,
}

/// The viewer-specific part of a story.
@freezed
abstract class StoryViewerState with _$StoryViewerState {
  /// Creates the state.
  const factory StoryViewerState({@Default(false) bool seen}) =
      _StoryViewerState;

  /// Decodes the API JSON.
  factory StoryViewerState.fromJson(Map<String, dynamic> json) =>
      _$StoryViewerStateFromJson(json);
}

/// One story (`StoryView`, contract §2).
@freezed
abstract class StoryView with _$StoryView {
  /// Creates a story.
  const factory StoryView({
    required String id,
    required UserSummary author,
    required String mediaUrl,
    required DateTime createdAt,
    @JsonKey(unknownEnumValue: StoryMediaType.image)
    @Default(StoryMediaType.image)
    StoryMediaType mediaType,
    String? thumbnailUrl,
    int? durationMs,
    String? caption,
    @JsonKey(unknownEnumValue: StoryVisibility.followers)
    @Default(StoryVisibility.followers)
    StoryVisibility visibility,
    int? viewsCount,
    DateTime? expiresAt,
    @Default(StoryViewerState()) StoryViewerState viewer,
  }) = _StoryView;

  /// Decodes the API JSON.
  factory StoryView.fromJson(Map<String, dynamic> json) =>
      _$StoryViewFromJson(json);
}

/// All active stories of one author (`StoryGroup`, contract §2).
@freezed
abstract class StoryGroup with _$StoryGroup {
  /// Creates a group.
  const factory StoryGroup({
    required UserSummary user,
    @Default(false) bool hasUnseen,
    @Default(<StoryView>[]) List<StoryView> stories,
  }) = _StoryGroup;

  /// Decodes the API JSON.
  factory StoryGroup.fromJson(Map<String, dynamic> json) =>
      _$StoryGroupFromJson(json);
}

/// One entry of `GET /stories/:id/viewers`.
@freezed
abstract class StoryViewerEntry with _$StoryViewerEntry {
  /// Creates an entry.
  const factory StoryViewerEntry({
    required UserSummary user,
    required DateTime viewedAt,
  }) = _StoryViewerEntry;

  /// Decodes the API JSON.
  factory StoryViewerEntry.fromJson(Map<String, dynamic> json) =>
      _$StoryViewerEntryFromJson(json);
}
