import 'package:flutter/foundation.dart';
import 'package:nova_app/core/media/media_uploader.dart';
import 'package:nova_app/shared/video/video_repository.dart';
import 'package:nova_app/shared/video/video_uploader.dart';

/// Product limits of the metadata fields (the API validates them again).
abstract final class VideoFieldLimits {
  /// Caption length.
  static const int caption = 2200;

  /// Description length.
  static const int description = 2000;

  /// Hashtags per video.
  static const int hashtags = 10;

  /// Characters of one hashtag (without `#`).
  static const int hashtagLength = 30;

  /// Shortest clip the trim UI allows.
  static const Duration minClip = Duration(seconds: 1);
}

/// Hashtag helpers shared by the caption field and the chip editor.
abstract final class Hashtags {
  static final RegExp _pattern = RegExp(
    r'#([\p{L}\p{N}_]{1,30})',
    unicode: true,
  );

  /// Normalises user input (`#Flutter ` → `flutter`); `null` when invalid.
  static String? normalize(String input) {
    final value = input.trim().replaceFirst(RegExp(r'^#+'), '').toLowerCase();
    if (value.isEmpty || value.length > VideoFieldLimits.hashtagLength) {
      return null;
    }
    return RegExp(r'^[\p{L}\p{N}_]+$', unicode: true).hasMatch(value)
        ? value
        : null;
  }

  /// Hashtags written inside [text], in order, unique.
  static List<String> extract(String text) {
    final seen = <String>{};
    return [
      for (final match in _pattern.allMatches(text))
        if (seen.add(match.group(1)!.toLowerCase()))
          match.group(1)!.toLowerCase(),
    ];
  }
}

/// Metadata the viewer can edit (create flow and draft editing).
@immutable
class VideoDetails {
  /// Creates details.
  const VideoDetails({
    this.caption = '',
    this.description = '',
    this.hashtags = const [],
    this.categoryId,
    this.visibility = 'PUBLIC',
    this.allowComments = true,
  });

  /// Caption (may contain `#tags`).
  final String caption;

  /// Longer description.
  final String description;

  /// Hashtags added as chips (without `#`).
  final List<String> hashtags;

  /// Selected category id.
  final String? categoryId;

  /// `PUBLIC`, `FOLLOWERS` or `PRIVATE`.
  final String visibility;

  /// Whether others may comment.
  final bool allowComments;

  /// Chips plus the tags typed in the caption, de-duplicated.
  List<String> get allHashtags {
    final result = <String>[...hashtags];
    for (final tag in Hashtags.extract(caption)) {
      if (!result.contains(tag)) result.add(tag);
    }
    return result;
  }

  /// Copy with changes ([clearCategory] removes the category).
  VideoDetails copyWith({
    String? caption,
    String? description,
    List<String>? hashtags,
    String? categoryId,
    bool clearCategory = false,
    String? visibility,
    bool? allowComments,
  }) => VideoDetails(
    caption: caption ?? this.caption,
    description: description ?? this.description,
    hashtags: hashtags ?? this.hashtags,
    categoryId: clearCategory ? null : categoryId ?? this.categoryId,
    visibility: visibility ?? this.visibility,
    allowComments: allowComments ?? this.allowComments,
  );

  /// Problems with these details (empty when valid).
  Set<DetailsIssue> validate() => {
    if (caption.trim().length > VideoFieldLimits.caption)
      DetailsIssue.captionTooLong,
    if (description.trim().length > VideoFieldLimits.description)
      DetailsIssue.descriptionTooLong,
    if (allHashtags.length > VideoFieldLimits.hashtags)
      DetailsIssue.tooManyHashtags,
  };

  /// `PATCH /videos/:id` body.
  VideoPatch toPatch() => VideoPatch(
    caption: caption.trim(),
    description: description.trim(),
    hashtags: allHashtags,
    categoryId: categoryId,
    visibility: visibility,
    allowComments: allowComments,
  );

  @override
  bool operator ==(Object other) =>
      other is VideoDetails &&
      other.caption == caption &&
      other.description == description &&
      listEquals(other.hashtags, hashtags) &&
      other.categoryId == categoryId &&
      other.visibility == visibility &&
      other.allowComments == allowComments;

  @override
  int get hashCode => Object.hash(
    caption,
    description,
    Object.hashAll(hashtags),
    categoryId,
    visibility,
    allowComments,
  );
}

/// A validation problem of [VideoDetails].
enum DetailsIssue {
  /// Caption longer than [VideoFieldLimits.caption].
  captionTooLong,

  /// Description longer than [VideoFieldLimits.description].
  descriptionTooLong,

  /// More than [VideoFieldLimits.hashtags] hashtags.
  tooManyHashtags,
}

/// A validation problem of the whole create form.
enum CreateIssue {
  /// No video chosen.
  noVideo,

  /// The selected range exceeds the maximum clip length.
  clipTooLong,

  /// The selected range is shorter than [VideoFieldLimits.minClip].
  clipTooShort,

  /// The file exceeds the maximum upload size.
  fileTooLarge,
}

/// The video being prepared for upload.
@immutable
class CreateFormState {
  /// Creates a form state.
  const CreateFormState({
    this.source,
    this.fileName = '',
    this.mimeType = 'video/mp4',
    this.total = Duration.zero,
    this.trimStart = Duration.zero,
    this.trimEnd = Duration.zero,
    this.coverTime,
    this.coverImage,
    this.details = const VideoDetails(),
  });

  /// The picked file (null before choosing).
  final UploadSource? source;

  /// Original file name.
  final String fileName;

  /// MIME type of the file.
  final String mimeType;

  /// Full duration of the file.
  final Duration total;

  /// Start of the kept range.
  final Duration trimStart;

  /// End of the kept range.
  final Duration trimEnd;

  /// Frame used as cover (null ⇒ server picks).
  final Duration? coverTime;

  /// Custom cover image (wins over [coverTime]).
  final PickedImage? coverImage;

  /// Metadata.
  final VideoDetails details;

  /// A file is chosen.
  bool get hasVideo => source != null;

  /// Length of the kept range.
  Duration get selected => trimEnd - trimStart;

  /// The range is narrower than the file.
  bool get isTrimmed => trimStart > Duration.zero || trimEnd < total;

  /// Whole-form problems for the given limits.
  Set<CreateIssue> validate({
    required Duration maxClip,
    required int maxBytes,
  }) => {
    if (!hasVideo) CreateIssue.noVideo,
    if (hasVideo && selected > maxClip) CreateIssue.clipTooLong,
    if (hasVideo && selected < VideoFieldLimits.minClip)
      CreateIssue.clipTooShort,
    if (source != null && source!.length > maxBytes) CreateIssue.fileTooLarge,
  };

  /// Copy with changes.
  CreateFormState copyWith({
    Duration? trimStart,
    Duration? trimEnd,
    Duration? coverTime,
    bool clearCoverTime = false,
    PickedImage? coverImage,
    bool clearCoverImage = false,
    VideoDetails? details,
  }) => CreateFormState(
    source: source,
    fileName: fileName,
    mimeType: mimeType,
    total: total,
    trimStart: trimStart ?? this.trimStart,
    trimEnd: trimEnd ?? this.trimEnd,
    coverTime: clearCoverTime ? null : coverTime ?? this.coverTime,
    coverImage: clearCoverImage ? null : coverImage ?? this.coverImage,
    details: details ?? this.details,
  );

  /// The upload job for this form.
  UploadJob toJob({required bool publish}) {
    final file = source!;
    final trimmed = isTrimmed;
    return UploadJob(
      source: file,
      customCover: coverImage,
      request: NewVideoRequest(
        fileName: fileName,
        mimeType: mimeType,
        sizeBytes: file.length,
        caption: details.caption.trim(),
        description: details.description.trim(),
        hashtags: details.allHashtags,
        categoryId: details.categoryId,
        visibility: details.visibility,
        allowComments: details.allowComments,
        trimStartMs: trimmed ? trimStart.inMilliseconds : null,
        trimEndMs: trimmed ? trimEnd.inMilliseconds : null,
        coverTimeMs: coverImage == null ? coverTime?.inMilliseconds : null,
        publish: publish,
      ),
    );
  }
}
