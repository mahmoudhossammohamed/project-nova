import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/shared/models/report_reason.dart';
import 'package:nova_app/shared/models/video_upload_models.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/feed_source.dart';

/// The three Home feeds (`GET /feed/*`).
enum FeedKind implements FeedSource {
  /// Personalised ranking.
  forYou('for-you'),

  /// Videos from followed creators.
  following('following'),

  /// Newest first.
  latest('latest');

  const FeedKind(this.path);

  /// Path segment under `/feed/`.
  final String path;
}

/// API values of the `channel` of `POST /videos/{id}/share`.
enum ShareChannel {
  /// The link was copied.
  copyLink('COPY_LINK'),

  /// Shared through the OS share sheet.
  external('EXTERNAL'),

  /// Sent to someone in a conversation.
  directMessage('DIRECT_MESSAGE'),

  /// Anything else.
  other('OTHER');

  const ShareChannel(this.apiValue);

  /// Wire value.
  final String apiValue;
}

/// Result of a like toggle.
@immutable
class LikeResult {
  /// Creates a result.
  const LikeResult({required this.liked, required this.likesCount});

  /// Server state after the call.
  final bool liked;

  /// Server counter after the call.
  final int likesCount;
}

/// Result of a save toggle.
@immutable
class SaveResult {
  /// Creates a result.
  const SaveResult({required this.saved, required this.savesCount});

  /// Server state after the call.
  final bool saved;

  /// Server counter after the call.
  final int savesCount;
}

/// Result of `POST /videos/:id/share`.
@immutable
class ShareResult {
  /// Creates a result.
  const ShareResult({required this.sharesCount, required this.shareUrl});

  /// Server counter after the call.
  final int sharesCount;

  /// Public link to share.
  final String shareUrl;
}

/// Everything `POST /videos` accepts.
@immutable
class NewVideoRequest {
  /// Creates the request body.
  const NewVideoRequest({
    required this.fileName,
    required this.mimeType,
    required this.sizeBytes,
    this.caption,
    this.description,
    this.hashtags = const [],
    this.categoryId,
    this.visibility = 'PUBLIC',
    this.allowComments = true,
    this.trimStartMs,
    this.trimEndMs,
    this.coverTimeMs,
    this.coverUploadId,
    this.publish = false,
  });

  /// Original file name.
  final String fileName;

  /// Source MIME type.
  final String mimeType;

  /// Source size.
  final int sizeBytes;

  /// Caption.
  final String? caption;

  /// Long description.
  final String? description;

  /// Hashtags without `#`.
  final List<String> hashtags;

  /// Category id.
  final String? categoryId;

  /// `PUBLIC`, `FOLLOWERS` or `PRIVATE`.
  final String visibility;

  /// Comments enabled.
  final bool allowComments;

  /// Server-side trim start.
  final int? trimStartMs;

  /// Server-side trim end.
  final int? trimEndMs;

  /// Frame used as the cover.
  final int? coverTimeMs;

  /// Uploaded custom cover image.
  final String? coverUploadId;

  /// Publish automatically once processing finished.
  final bool publish;

  /// Request JSON (empty optional fields are omitted).
  Map<String, Object?> toJson() => {
    'fileName': fileName,
    'mimeType': mimeType,
    'sizeBytes': sizeBytes,
    if (caption != null && caption!.isNotEmpty) 'caption': caption,
    if (description != null && description!.isNotEmpty)
      'description': description,
    if (hashtags.isNotEmpty) 'hashtags': hashtags,
    'categoryId': ?categoryId,
    'visibility': visibility,
    'allowComments': allowComments,
    'trimStartMs': ?trimStartMs,
    'trimEndMs': ?trimEndMs,
    'coverTimeMs': ?coverTimeMs,
    'coverUploadId': ?coverUploadId,
    'publish': publish,
  };
}

/// Fields editable with `PATCH /videos/:id`.
@immutable
class VideoPatch {
  /// Creates a patch.
  const VideoPatch({
    this.caption,
    this.description,
    this.hashtags,
    this.categoryId,
    this.visibility,
    this.allowComments,
    this.coverUploadId,
  });

  /// New caption.
  final String? caption;

  /// New description.
  final String? description;

  /// New hashtags.
  final List<String>? hashtags;

  /// New category.
  final String? categoryId;

  /// New visibility.
  final String? visibility;

  /// New comments switch.
  final bool? allowComments;

  /// New custom cover.
  final String? coverUploadId;

  /// Request JSON with the provided fields only.
  Map<String, Object?> toJson() => {
    'caption': ?caption,
    'description': ?description,
    'hashtags': ?hashtags,
    'categoryId': ?categoryId,
    'visibility': ?visibility,
    'allowComments': ?allowComments,
    'coverUploadId': ?coverUploadId,
  };
}

/// Video endpoints shared by the feed, comments, profile and create flows.
abstract interface class VideoRepository {
  /// One page of a Home feed.
  Future<CursorPage<VideoView>> feed(
    FeedKind kind, {
    String? cursor,
    int limit,
  });

  /// `GET /videos/:id`.
  Future<VideoView> video(String id);

  /// Likes (`like == true`) or unlikes.
  Future<LikeResult> setLiked(String id, {required bool like});

  /// Saves (`save == true`) or unsaves.
  Future<SaveResult> setSaved(String id, {required bool save});

  /// Records a share and returns the public link.
  Future<ShareResult> share(String id, {ShareChannel channel});

  /// Reports a view.
  Future<void> reportView(
    String id, {
    required int watchedMs,
    required bool completed,
  });

  /// Reports the video to moderators.
  Future<void> report(String id, ReportReason reason, {String? details});

  /// Marks (`notInterested == true`) or unmarks the video as "not
  /// interested": it is hidden from this viewer's ranked feed and its creator
  /// is demoted.
  Future<void> setNotInterested(String id, {required bool notInterested});

  /// Follows (`follow == true`) or unfollows the creator.
  Future<void> setFollowing(String userId, {required bool follow});

  /// `GET /me/drafts`.
  Future<CursorPage<VideoView>> drafts({String? cursor, int limit});

  /// `GET /categories`.
  Future<List<CategoryView>> categories();

  /// `POST /videos`.
  Future<CreatedVideo> create(NewVideoRequest request);

  /// `POST /videos/:id/upload-url`.
  Future<UploadTarget> refreshUploadUrl(String id);

  /// `POST /videos/:id/upload-complete`.
  Future<VideoView> completeUpload(String id);

  /// `GET /videos/:id/status`.
  Future<VideoStatus> status(String id);

  /// `POST /videos/:id/publish`.
  Future<VideoView> publish(String id);

  /// `PATCH /videos/:id`.
  Future<VideoView> update(String id, VideoPatch patch);

  /// `DELETE /videos/:id`.
  Future<void> delete(String id);

  /// `POST /uploads` for a custom cover image.
  Future<UploadTarget> createCoverUpload({
    required String mimeType,
    required int sizeBytes,
    required String fileName,
  });

  /// `POST /uploads/:id/complete`.
  Future<void> completeUploadAsset(String uploadId);
}

/// [VideoRepository] over the REST API.
class ApiVideoRepository implements VideoRepository {
  /// Creates the repository.
  ApiVideoRepository(this._api);

  final ApiClient _api;

  static String _id(String id) => Uri.encodeComponent(id);

  @override
  Future<CursorPage<VideoView>> feed(
    FeedKind kind, {
    String? cursor,
    int limit = 10,
  }) async => CursorPage.fromJson(
    await _api.get(
      '/feed/${kind.path}',
      query: {'cursor': cursor, 'limit': limit},
    ),
    VideoView.fromJson,
  );

  @override
  Future<VideoView> video(String id) async =>
      parseJson(await _api.get('/videos/${_id(id)}'), VideoView.fromJson);

  @override
  Future<LikeResult> setLiked(String id, {required bool like}) async {
    final path = '/videos/${_id(id)}/like';
    final body = like ? await _api.post(path) : await _api.delete(path);
    return parseJson(
      body,
      (json) => LikeResult(
        liked: (json['liked'] as bool?) ?? like,
        likesCount: (json['likesCount'] as num).toInt(),
      ),
    );
  }

  @override
  Future<SaveResult> setSaved(String id, {required bool save}) async {
    final path = '/videos/${_id(id)}/save';
    final body = save ? await _api.post(path) : await _api.delete(path);
    return parseJson(
      body,
      (json) => SaveResult(
        saved: (json['saved'] as bool?) ?? save,
        savesCount: (json['savesCount'] as num).toInt(),
      ),
    );
  }

  @override
  Future<ShareResult> share(
    String id, {
    ShareChannel channel = ShareChannel.external,
  }) async => parseJson(
    await _api.post(
      '/videos/${_id(id)}/share',
      data: {'channel': channel.apiValue},
    ),
    (json) => ShareResult(
      sharesCount: (json['sharesCount'] as num).toInt(),
      shareUrl: json['shareUrl'] as String,
    ),
  );

  @override
  Future<void> reportView(
    String id, {
    required int watchedMs,
    required bool completed,
  }) async {
    await _api.post(
      '/videos/${_id(id)}/views',
      data: {'watchedMs': watchedMs, 'completed': completed},
    );
  }

  @override
  Future<void> report(String id, ReportReason reason, {String? details}) async {
    await _api.post(
      '/videos/${_id(id)}/report',
      data: {
        'reason': reason.apiValue,
        if (details != null && details.trim().isNotEmpty)
          'details': details.trim(),
      },
    );
  }

  @override
  Future<void> setNotInterested(
    String id, {
    required bool notInterested,
  }) async {
    final path = '/videos/${_id(id)}/not-interested';
    if (notInterested) {
      await _api.post(path);
    } else {
      await _api.delete(path);
    }
  }

  @override
  Future<void> setFollowing(String userId, {required bool follow}) async {
    final path = '/users/${_id(userId)}/follow';
    if (follow) {
      await _api.post(path);
    } else {
      await _api.delete(path);
    }
  }

  @override
  Future<CursorPage<VideoView>> drafts({
    String? cursor,
    int limit = 20,
  }) async => CursorPage.fromJson(
    await _api.get('/me/drafts', query: {'cursor': cursor, 'limit': limit}),
    VideoView.fromJson,
  );

  @override
  Future<List<CategoryView>> categories() async => [
    for (final json in asJsonList(
      await _api.get('/categories', authenticated: false),
    ))
      CategoryView.fromJson(json),
  ];

  @override
  Future<CreatedVideo> create(NewVideoRequest request) async => parseJson(
    await _api.post('/videos', data: request.toJson()),
    (json) => CreatedVideo(
      video: VideoView.fromJson(asJsonObject(json['video'])),
      upload: UploadTarget.fromJson(asJsonObject(json['upload'])),
    ),
  );

  @override
  Future<UploadTarget> refreshUploadUrl(String id) async => parseJson(
    await _api.post('/videos/${_id(id)}/upload-url'),
    UploadTarget.fromJson,
  );

  @override
  Future<VideoView> completeUpload(String id) async => parseJson(
    await _api.post('/videos/${_id(id)}/upload-complete'),
    VideoView.fromJson,
  );

  @override
  Future<VideoStatus> status(String id) async => parseJson(
    await _api.get('/videos/${_id(id)}/status'),
    VideoStatus.fromJson,
  );

  @override
  Future<VideoView> publish(String id) async => parseJson(
    await _api.post('/videos/${_id(id)}/publish'),
    VideoView.fromJson,
  );

  @override
  Future<VideoView> update(String id, VideoPatch patch) async => parseJson(
    await _api.patch('/videos/${_id(id)}', data: patch.toJson()),
    VideoView.fromJson,
  );

  @override
  Future<void> delete(String id) async {
    await _api.delete('/videos/${_id(id)}');
  }

  @override
  Future<UploadTarget> createCoverUpload({
    required String mimeType,
    required int sizeBytes,
    required String fileName,
  }) async => parseJson(
    await _api.post(
      '/uploads',
      data: {
        'purpose': 'VIDEO_COVER',
        'mimeType': mimeType,
        'sizeBytes': sizeBytes,
        'fileName': fileName,
      },
    ),
    UploadTarget.fromJson,
  );

  @override
  Future<void> completeUploadAsset(String uploadId) async {
    await _api.post('/uploads/${_id(uploadId)}/complete');
  }
}

/// The shared video repository.
final videoRepositoryProvider = Provider<VideoRepository>(
  (ref) => ApiVideoRepository(ref.watch(apiClientProvider)),
);
