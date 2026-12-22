import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/shared/models/video_upload_models.dart';
import 'package:nova_app/shared/video/upload_manager.dart';
import 'package:nova_app/shared/video/video_repository.dart';
import 'package:nova_app/shared/video/video_uploader.dart';

import '../support/harness.dart';
import '../support/video_fakes.dart';

void main() {
  late FakeVideoRepository repo;
  late StorageAdapter storage;
  late ProviderContainer container;

  const request = NewVideoRequest(
    fileName: 'a.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 3000,
    caption: 'My clip',
    publish: true,
  );

  UploadJob job() => UploadJob(source: MemoryUploadSource(), request: request);

  UploadManager manager() => container.read(uploadManagerProvider.notifier);
  UploadState state() => container.read(uploadManagerProvider);

  setUp(() async {
    repo = FakeVideoRepository();
    repo.onCreate = (r) => CreatedVideo(
      video: videoFixture('v1', published: false),
      upload: const UploadTarget(uploadId: 'u', url: 'https://storage.test/p'),
    );
    repo.statuses.add(
      const VideoStatus(status: ProcessingStatus.ready, progress: 100),
    );
    storage = StorageAdapter([const PutOutcome.ok()]);
    final h = await TestHarness.create();
    container = ProviderContainer(
      retry: (_, _) => null,
      overrides: [
        ...h.overrides,
        videoRepositoryProvider.overrideWithValue(repo),
        videoUploaderProvider.overrideWith(
          (ref) => VideoUploader(
            repository: repo,
            storage: Dio()..httpClientAdapter = storage,
            uploadCover: (_) async => 'cover',
            delay: (_) async {},
            maxAttempts: 1,
          ),
        ),
      ],
    );
    addTearDown(container.dispose);
  });

  test('completes, publishes and clears the resume record', () async {
    await manager().start(job());
    expect(state().stage, UploadStage.done);
    expect(state().result?.isPublished, isTrue);
    expect(state().overall, 1);
    expect(manager().pending, isNull);
  });

  test('a draft id is remembered until the upload finishes', () async {
    storage = StorageAdapter([const PutOutcome.status(500)]);
    await manager().start(job());
    expect(state().stage, UploadStage.failed);
    expect(state().failure, isA<ServerFailure>());
    expect(manager().pending?.videoId, 'v1');
    expect(manager().pending?.caption, 'My clip');
  });

  test(
    'late upload progress and completion ignore a disposed manager',
    () async {
      final gate = storage.gateNext();
      final running = manager().start(job());
      await eventually(() => storage.requests.isNotEmpty);
      container.dispose();
      gate.complete();
      await running;
      expect(repo.calls, contains('publish:v1'));
    },
  );

  test('retry reuses the draft instead of creating another', () async {
    repo.onRefresh = (id) =>
        const UploadTarget(uploadId: 'u', url: 'https://storage.test/p2');
    storage = StorageAdapter([
      const PutOutcome.status(500),
      const PutOutcome.ok(),
    ]);
    await manager().start(job());
    expect(state().stage, UploadStage.failed);
    await manager().retry();
    expect(state().stage, UploadStage.done);
    expect(repo.calls.where((c) => c == 'create'), hasLength(1));
    expect(repo.calls, contains('refresh:v1'));
    expect(manager().pending, isNull);
  });

  test('cancel stops the upload and deletes the draft', () async {
    final gate = storage.gateNext();
    final running = manager().start(job());
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(state().isActive, isTrue);
    await manager().cancel();
    gate.complete();
    await running;
    expect(state().stage, UploadStage.cancelled);
    expect(repo.calls, contains('delete:v1'));
    expect(manager().pending, isNull);
  });

  test('a second start while active is ignored; dismiss resets', () async {
    final gate = storage.gateNext();
    final running = manager().start(job());
    await Future<void>.delayed(const Duration(milliseconds: 50));
    await manager().start(job());
    expect(repo.calls.where((c) => c == 'create'), hasLength(1));
    gate.complete();
    await running;
    manager().dismiss();
    expect(state().stage, UploadStage.idle);
  });
}
