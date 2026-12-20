import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/media/media_uploader.dart';
import 'package:nova_app/shared/models/video_upload_models.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/video_repository.dart';
import 'package:nova_app/shared/video/video_uploader.dart';

import '../support/video_fakes.dart';

void main() {
  late FakeVideoRepository repo;
  late StorageAdapter storage;
  late List<Duration> delays;
  late List<UploadProgress> progress;
  late DateTime clock;

  const request = NewVideoRequest(
    fileName: 'a.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 3000,
    caption: 'hi',
    publish: true,
    trimStartMs: 500,
    trimEndMs: 4000,
  );

  UploadTarget target(String url, {DateTime? expires}) => UploadTarget(
    uploadId: 'u1',
    url: url,
    headers: const {'x-amz-acl': 'private'},
    expiresAt: expires,
  );

  VideoUploader makeUploader({int maxAttempts = 4}) {
    final dio = Dio()..httpClientAdapter = storage;
    return VideoUploader(
      repository: repo,
      storage: dio,
      uploadCover: (_) async => 'cover-1',
      delay: (d) async => delays.add(d),
      now: () => clock,
      maxAttempts: maxAttempts,
    );
  }

  Future<VideoView> run(
    VideoUploader uploader, {
    CancelToken? token,
    UploadJob? job,
  }) => uploader.run(
    job ?? UploadJob(source: MemoryUploadSource(), request: request),
    cancelToken: token ?? CancelToken(),
    onProgress: progress.add,
  );

  setUp(() {
    repo = FakeVideoRepository()
      ..onCreate = ((r) => CreatedVideo(
        video: videoFixture('v1', published: false),
        upload: target('https://storage.test/put-1'),
      ))
      ..statuses.addAll(const [
        VideoStatus(status: ProcessingStatus.processing, progress: 40),
        VideoStatus(status: ProcessingStatus.ready, progress: 100),
      ]);
    storage = StorageAdapter([const PutOutcome.ok()]);
    delays = [];
    progress = [];
    clock = DateTime.utc(2025);
  });

  test('happy path: create → PUT → complete → poll → publish', () async {
    final video = await run(makeUploader());

    expect(video.isPublished, isTrue);
    expect(repo.calls, [
      'create',
      'complete:v1',
      'status:v1',
      'status:v1',
      'video:v1',
      'publish:v1',
    ]);
    final put = storage.requests.single;
    expect(put.method, 'PUT');
    expect(put.uri.toString(), 'https://storage.test/put-1');
    expect(put.headers['x-amz-acl'], 'private');
    expect(put.headers.containsKey('Authorization'), isFalse);
    expect(delays, [const Duration(seconds: 2)]);
  });

  test('reports increasing transfer progress then processing', () async {
    await run(makeUploader());
    final uploading = progress
        .where((p) => p.stage == UploadStage.uploading)
        .map((p) => p.fraction)
        .toList();
    expect(uploading.last, 1);
    expect(uploading.any((f) => f > 0 && f < 1), isTrue);
    expect(uploading, orderedEquals([...uploading]..sort()));
    final processing = progress
        .where((p) => p.stage == UploadStage.processing)
        .map((p) => p.fraction);
    expect(processing, contains(0.4));
    expect(progress.last.stage, UploadStage.done);
  });

  test('sends trim and does not publish drafts', () async {
    NewVideoRequest? sent;
    repo.onCreate = (r) {
      sent = r;
      return CreatedVideo(
        video: videoFixture('v1', published: false),
        upload: target('https://storage.test/put-1'),
      );
    };
    const draft = NewVideoRequest(
      fileName: 'a.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 3000,
      trimStartMs: 500,
      trimEndMs: 4000,
    );
    await run(
      makeUploader(),
      job: UploadJob(source: MemoryUploadSource(), request: draft),
    );
    expect(sent!.trimStartMs, 500);
    expect(sent!.trimEndMs, 4000);
    expect(repo.calls.where((c) => c.startsWith('publish')), isEmpty);
  });

  test('uploads a custom cover first and references it', () async {
    NewVideoRequest? sent;
    repo.onCreate = (r) {
      sent = r;
      return CreatedVideo(
        video: videoFixture('v1', published: false),
        upload: target('https://storage.test/put-1'),
      );
    };
    await run(
      makeUploader(),
      job: UploadJob(
        source: MemoryUploadSource(),
        request: request,
        customCover: _cover,
      ),
    );
    expect(sent!.coverUploadId, 'cover-1');
  });

  test('retries transient failures with exponential backoff', () async {
    storage = StorageAdapter([
      PutOutcome.offline(),
      const PutOutcome.status(503),
      const PutOutcome.ok(),
    ]);
    await run(makeUploader());
    expect(storage.requests, hasLength(3));
    expect(delays.take(2), [
      const Duration(seconds: 1),
      const Duration(seconds: 2),
    ]);
  });

  test('gives up after maxAttempts with the mapped failure', () async {
    storage = StorageAdapter([const PutOutcome.status(500)]);
    await expectLater(
      run(makeUploader(maxAttempts: 3)),
      throwsA(isA<ServerFailure>()),
    );
    expect(storage.requests, hasLength(3));
    expect(repo.calls, ['create']);
  });

  test('a client error is not retried', () async {
    storage = StorageAdapter([const PutOutcome.status(400)]);
    await expectLater(run(makeUploader()), throwsA(isA<AppFailure>()));
    expect(storage.requests, hasLength(1));
  });

  test('403 from storage refreshes the signed URL and retries', () async {
    repo.onRefresh = (id) => target('https://storage.test/put-2');
    storage = StorageAdapter([
      const PutOutcome.status(403),
      const PutOutcome.ok(),
    ]);
    await run(makeUploader());
    expect(repo.calls, contains('refresh:v1'));
    expect(storage.requests.map((r) => r.uri.toString()), [
      'https://storage.test/put-1',
      'https://storage.test/put-2',
    ]);
  });

  test('an already expired URL is refreshed before sending', () async {
    repo.onCreate = (r) => CreatedVideo(
      video: videoFixture('v1', published: false),
      upload: target(
        'https://storage.test/old',
        expires: clock.subtract(const Duration(minutes: 1)),
      ),
    );
    repo.onRefresh = (id) => target('https://storage.test/fresh');
    await run(makeUploader());
    expect(
      storage.requests.single.uri.toString(),
      'https://storage.test/fresh',
    );
  });

  test('resume skips creation and asks for a new URL', () async {
    repo.onRefresh = (id) => target('https://storage.test/resumed');
    await run(
      makeUploader(),
      job: UploadJob(
        source: MemoryUploadSource(),
        request: request,
        resumeVideoId: 'v9',
      ),
    );
    expect(repo.calls.first, 'refresh:v9');
    expect(repo.calls, isNot(contains('create')));
  });

  test('cancel during the transfer aborts without completing', () async {
    final gate = storage.gateNext();
    final token = CancelToken();
    final future = run(makeUploader(), token: token);
    final expectation = expectLater(future, throwsA(isA<UploadCancelled>()));
    await Future<void>.delayed(const Duration(milliseconds: 50));
    token.cancel('user');
    gate.complete();
    await expectation;
    expect(repo.calls, ['create']);
  });

  test('server-side processing failure surfaces as a failure', () async {
    repo.statuses
      ..clear()
      ..add(
        const VideoStatus(status: ProcessingStatus.failed, error: 'bad codec'),
      );
    await expectLater(
      run(makeUploader()),
      throwsA(
        isA<UnknownFailure>().having(
          (f) => f.code,
          'code',
          'VIDEO_PROCESSING_FAILED',
        ),
      ),
    );
  });

  test('transient status errors do not abort polling', () async {
    var calls = 0;
    final flaky = _FlakyStatusRepo(repo, () => calls++ == 0);
    final dio = Dio()..httpClientAdapter = storage;
    final uploader = VideoUploader(
      repository: flaky,
      storage: dio,
      uploadCover: (_) async => 'c',
      delay: (d) async => delays.add(d),
      now: () => clock,
    );
    await run(uploader);
    expect(calls, greaterThan(1));
  });

  test('backoff doubles and caps', () {
    expect(VideoUploader.backoff(0), const Duration(seconds: 1));
    expect(VideoUploader.backoff(3), const Duration(seconds: 8));
    expect(VideoUploader.backoff(50), const Duration(seconds: 32));
  });
}

class _FlakyStatusRepo extends FakeVideoRepository {
  _FlakyStatusRepo(this._inner, this._failNow) {
    onCreate = _inner.onCreate;
  }

  final FakeVideoRepository _inner;
  final bool Function() _failNow;

  @override
  Future<VideoStatus> status(String id) async {
    if (_failNow()) throw const OfflineFailure();
    return const VideoStatus(status: ProcessingStatus.ready, progress: 100);
  }
}

final _cover = PickedImage(
  bytes: Uint8List(10),
  mimeType: 'image/jpeg',
  fileName: 'c.jpg',
);
