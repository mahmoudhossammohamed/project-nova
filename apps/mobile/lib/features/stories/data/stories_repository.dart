import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/shared/models/report_reason.dart';
import 'package:nova_app/shared/models/story_view.dart';

/// Stories REST API (`docs/api/API_CONTRACT.md` §3.9). Throws `AppFailure`;
/// every route answers `404 FEATURE_DISABLED` while the flag is off.
class StoriesRepository {
  /// Creates the repository.
  StoriesRepository(this._api);

  final ApiClient _api;

  /// `GET /stories/feed` – me + followed users, unseen first.
  Future<List<StoryGroup>> feed() async {
    final body = await _api.get('/stories/feed');
    final list = body is Map ? body['items'] ?? body['data'] : body;
    if (list is! List) return const [];
    return [
      for (final item in list)
        if (item is Map) StoryGroup.fromJson(asJsonObject(item)),
    ];
  }

  /// `GET /users/:id/stories`.
  Future<List<StoryView>> userStories(String userId) async {
    final body = await _api.get(
      '/users/${Uri.encodeComponent(userId)}/stories',
    );
    final list = body is Map ? body['items'] ?? body['data'] : body;
    if (list is! List) return const [];
    return [
      for (final item in list)
        if (item is Map) StoryView.fromJson(asJsonObject(item)),
    ];
  }

  /// `POST /stories`.
  Future<StoryView> create({
    required String uploadId,
    required StoryMediaType mediaType,
    required StoryVisibility visibility,
    String? caption,
  }) async => parseJson(
    await _api.post(
      '/stories',
      data: {
        'uploadId': uploadId,
        'mediaType': mediaType == StoryMediaType.video ? 'VIDEO' : 'IMAGE',
        'visibility': switch (visibility) {
          StoryVisibility.public => 'PUBLIC',
          StoryVisibility.followers => 'FOLLOWERS',
          StoryVisibility.private => 'PRIVATE',
        },
        if (caption != null && caption.trim().isNotEmpty)
          'caption': caption.trim(),
      },
    ),
    StoryView.fromJson,
  );

  /// `POST /stories/:id/view` (idempotent).
  Future<void> markViewed(String id) async {
    await _api.post('/stories/${Uri.encodeComponent(id)}/view');
  }

  /// `GET /stories/:id/viewers` (owner only).
  Future<CursorPage<StoryViewerEntry>> viewers(
    String id, {
    String? cursor,
  }) async => CursorPage.fromJson(
    await _api.get(
      '/stories/${Uri.encodeComponent(id)}/viewers',
      query: {'cursor': cursor, 'limit': 30},
    ),
    StoryViewerEntry.fromJson,
  );

  /// `DELETE /stories/:id`.
  Future<void> delete(String id) async {
    await _api.delete('/stories/${Uri.encodeComponent(id)}');
  }

  /// `POST /stories/:id/report`.
  Future<void> report(String id, ReportReason reason, {String? details}) async {
    await _api.post(
      '/stories/${Uri.encodeComponent(id)}/report',
      data: {
        'reason': reason.apiValue,
        if (details != null && details.trim().isNotEmpty)
          'details': details.trim(),
      },
    );
  }
}
