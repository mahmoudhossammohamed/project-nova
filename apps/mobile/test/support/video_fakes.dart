import 'dart:async';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/models/video_upload_models.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/video_repository.dart';
import 'package:nova_app/shared/video/video_uploader.dart';

/// A published video with sensible defaults.
VideoView videoFixture(
  String id, {
  String authorId = 'author-1',
  int likes = 10,
  int saves = 2,
  bool liked = false,
  bool saved = false,
  bool following = false,
  String caption = 'Hello #nova',
  bool allowComments = true,
  bool published = true,
  String? processingStatus,
  String? thumbnailUrl,
}) => VideoView(
  id: id,
  author: UserSummary(
    id: authorId,
    username: 'ada',
    displayName: 'Ada Lovelace',
  ),
  caption: caption,
  hashtags: const ['nova'],
  allowComments: allowComments,
  playback: VideoPlayback(
    hlsUrl: 'https://cdn.test/v.m3u8',
    mp4Url: 'https://cdn.test/v.mp4',
    thumbnailUrl: thumbnailUrl,
    durationMs: 12000,
    aspectRatio: 0.5625,
  ),
  stats: VideoStats(views: 1500, likes: likes, comments: 3, saves: saves),
  viewer: VideoViewerState(
    liked: liked,
    saved: saved,
    isFollowingAuthor: following,
  ),
  isPublished: published,
  processingStatus: processingStatus,
);

/// In-memory [VideoRepository]; unscripted calls throw so tests stay honest.
class FakeVideoRepository implements VideoRepository {
  final List<String> calls = [];
  final Map<String, List<VideoView>> pages = {};

  Object? likeError;
  Object? saveError;
  Object? followError;
  Completer<void>? likeGate;
  Completer<void>? saveGate;
  Completer<void>? followGate;

  List<List<VideoView>> feedPages = [];
  int feedCalls = 0;

  CreatedVideo Function(NewVideoRequest request)? onCreate;
  UploadTarget Function(String id)? onRefresh;
  final List<VideoStatus> statuses = [];
  VideoView? readyVideo;
  Object? createError;
  Object? completeError;

  @override
  Future<CursorPage<VideoView>> feed(
    FeedKind kind, {
    String? cursor,
    int limit = 20,
  }) async {
    calls.add('feed:${kind.path}:$cursor');
    final index = feedCalls++;
    final items = index < feedPages.length ? feedPages[index] : <VideoView>[];
    return CursorPage(
      items: items,
      nextCursor: index + 1 < feedPages.length ? 'c${index + 1}' : null,
    );
  }

  @override
  Future<LikeResult> setLiked(String id, {required bool like}) async {
    calls.add('like:$id:$like');
    await likeGate?.future;
    final error = likeError;
    if (error != null) throw error;
    return LikeResult(liked: like, likesCount: like ? 11 : 9);
  }

  @override
  Future<SaveResult> setSaved(String id, {required bool save}) async {
    calls.add('save:$id:$save');
    await saveGate?.future;
    final error = saveError;
    if (error != null) throw error;
    return SaveResult(saved: save, savesCount: save ? 3 : 1);
  }

  @override
  Future<void> setFollowing(String userId, {required bool follow}) async {
    calls.add('follow:$userId:$follow');
    await followGate?.future;
    final error = followError;
    if (error != null) throw error;
  }

  @override
  Future<CreatedVideo> create(NewVideoRequest request) async {
    calls.add('create');
    final error = createError;
    if (error != null) throw error;
    return onCreate!(request);
  }

  @override
  Future<UploadTarget> refreshUploadUrl(String id) async {
    calls.add('refresh:$id');
    return onRefresh!(id);
  }

  @override
  Future<VideoView> completeUpload(String id) async {
    calls.add('complete:$id');
    final error = completeError;
    if (error != null) throw error;
    return videoFixture(id, published: false);
  }

  @override
  Future<VideoStatus> status(String id) async {
    calls.add('status:$id');
    return statuses.length > 1 ? statuses.removeAt(0) : statuses.first;
  }

  @override
  Future<VideoView> video(String id) async {
    calls.add('video:$id');
    return readyVideo ?? videoFixture(id, published: false);
  }

  @override
  Future<void> delete(String id) async => calls.add('delete:$id');

  @override
  Future<VideoView> publish(String id) async {
    calls.add('publish:$id');
    return videoFixture(id);
  }

  @override
  dynamic noSuchMethod(Invocation invocation) =>
      throw UnimplementedError('${invocation.memberName}');
}

/// One scripted outcome of a storage PUT.
class PutOutcome {
  const PutOutcome.ok() : status = 200, error = null;
  const PutOutcome.status(this.status) : error = null;
  PutOutcome.offline()
    : status = 0,
      error = DioException.connectionError(
        requestOptions: RequestOptions(),
        reason: 'offline',
      );

  final int status;
  final DioException? error;
}

/// Storage transport that really consumes the request body so
/// `onSendProgress` fires, then answers with the scripted outcome.
class StorageAdapter implements HttpClientAdapter {
  StorageAdapter(this.outcomes);

  final List<PutOutcome> outcomes;
  final List<RequestOptions> requests = [];
  final List<Completer<void>> _gates = [];

  /// Blocks the next PUT after its body was consumed until completed.
  Completer<void> gateNext() {
    final gate = Completer<void>();
    _gates.add(gate);
    return gate;
  }

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    if (requestStream != null) await requestStream.drain<void>();
    if (_gates.isNotEmpty) {
      final gate = _gates.removeAt(0);
      await Future.any<void>([gate.future, ?cancelFuture]);
      if (options.cancelToken?.isCancelled ?? false) {
        throw DioException.requestCancelled(
          requestOptions: options,
          reason: 'cancelled',
        );
      }
    }
    final outcome = outcomes.length > 1 ? outcomes.removeAt(0) : outcomes.first;
    final error = outcome.error;
    if (error != null) {
      throw DioException(
        requestOptions: options,
        type: error.type,
        error: error.error,
      );
    }
    return ResponseBody.fromString('', outcome.status);
  }

  @override
  void close({bool force = false}) {}
}

/// In-memory upload source of [length] bytes.
class MemoryUploadSource implements UploadSource {
  MemoryUploadSource({this.length = 3000});

  @override
  String get path => '/tmp/none.mp4';

  @override
  final int length;

  @override
  Stream<List<int>> openRead() async* {
    var left = length;
    while (left > 0) {
      final chunk = left > 1000 ? 1000 : left;
      left -= chunk;
      yield Uint8List(chunk);
    }
  }
}

/// Helper: an expected [AppFailure] matcher type.
bool isFailure(Object? e) => e is AppFailure;
