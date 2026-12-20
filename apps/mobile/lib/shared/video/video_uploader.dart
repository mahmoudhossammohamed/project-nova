import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/media/media_uploader.dart';
import 'package:nova_app/core/network/error_mapper.dart';
import 'package:nova_app/shared/models/video_upload_models.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/video_repository.dart';

/// Bytes of a local file that can be streamed more than once (retries).
abstract interface class UploadSource {
  /// Path on disk (used for the resume record and previews).
  String get path;

  /// Size in bytes.
  int get length;

  /// A fresh stream of the content.
  Stream<List<int>> openRead();
}

/// [UploadSource] over a file on disk.
class FileUploadSource implements UploadSource {
  /// Creates the source; [length] must be the file's current size.
  FileUploadSource(this.path, this.length);

  /// Opens [path] when it exists.
  static Future<FileUploadSource?> open(String path) async {
    final file = File(path);
    if (!file.existsSync()) return null;
    return FileUploadSource(path, await file.length());
  }

  @override
  final String path;

  @override
  final int length;

  @override
  Stream<List<int>> openRead() => File(path).openRead();
}

/// Where an upload currently is.
enum UploadStage {
  /// Nothing running.
  idle,

  /// Creating the draft / refreshing the signed URL.
  preparing,

  /// Transferring bytes.
  uploading,

  /// Server transcoding.
  processing,

  /// Publishing the processed video.
  publishing,

  /// Finished successfully.
  done,

  /// Stopped by an error.
  failed,

  /// Stopped by the user.
  cancelled,
}

/// Progress callback payload.
@immutable
class UploadProgress {
  /// Creates a progress report.
  const UploadProgress(this.stage, this.fraction, {this.videoId});

  /// Current stage.
  final UploadStage stage;

  /// 0..1 inside [stage].
  final double fraction;

  /// Draft id, once created.
  final String? videoId;
}

/// Everything needed to upload one video.
@immutable
class UploadJob {
  /// Creates a job.
  const UploadJob({
    required this.source,
    required this.request,
    this.customCover,
    this.resumeVideoId,
  });

  /// The file.
  final UploadSource source;

  /// Metadata sent to `POST /videos`.
  final NewVideoRequest request;

  /// Cover image picked by the viewer (uploaded first).
  final PickedImage? customCover;

  /// Draft that already exists (resume / retry): creation is skipped.
  final String? resumeVideoId;

  /// Same job bound to an existing draft.
  UploadJob resumed(String videoId) => UploadJob(
    source: source,
    request: request,
    customCover: customCover,
    resumeVideoId: videoId,
  );
}

/// The user cancelled the upload.
class UploadCancelled implements Exception {
  /// Creates the exception.
  const UploadCancelled();
}

/// Runs the whole upload protocol (contract §3.4):
/// create → PUT to the signed URL → upload-complete → poll status → publish.
///
/// Pure Dart over injected collaborators so it can be tested with a fake Dio
/// adapter and no real delays.
class VideoUploader {
  /// Creates the uploader. [storage] must not carry auth interceptors: the
  /// signed URL is a third-party endpoint and never receives the bearer token.
  VideoUploader({
    required VideoRepository repository,
    required Dio storage,
    required Future<String> Function(PickedImage image) uploadCover,
    Future<void> Function(Duration)? delay,
    DateTime Function()? now,
    this.maxAttempts = 4,
    this.pollInterval = const Duration(seconds: 2),
    this.processingTimeout = const Duration(minutes: 15),
  }) : _repo = repository,
       _storage = storage,
       _uploadCover = uploadCover,
       _delay = delay ?? Future<void>.delayed,
       _now = now ?? DateTime.now;

  final VideoRepository _repo;
  final Dio _storage;
  final Future<String> Function(PickedImage image) _uploadCover;
  final Future<void> Function(Duration) _delay;
  final DateTime Function() _now;

  /// Transfer attempts before giving up on a transient error.
  final int maxAttempts;

  /// Delay between status polls.
  final Duration pollInterval;

  /// Longest wait for the server to finish processing.
  final Duration processingTimeout;

  /// Delay before retry number [attempt] (0-based): 1s, 2s, 4s, …
  @visibleForTesting
  static Duration backoff(int attempt) =>
      Duration(seconds: 1 << attempt.clamp(0, 5));

  static bool _retryable(AppFailure failure) =>
      failure is OfflineFailure ||
      failure is TimeoutFailure ||
      failure is ServerFailure ||
      failure is RateLimitedFailure;

  /// Executes [job]. Throws [AppFailure] or [UploadCancelled].
  ///
  /// [onCreated] fires once the draft exists (persist the resume record).
  Future<VideoView> run(
    UploadJob job, {
    required CancelToken cancelToken,
    required void Function(UploadProgress progress) onProgress,
    void Function(String videoId)? onCreated,
  }) async {
    void check() {
      if (cancelToken.isCancelled) throw const UploadCancelled();
    }

    String? videoId = job.resumeVideoId;
    onProgress(UploadProgress(UploadStage.preparing, 0, videoId: videoId));

    UploadTarget target;
    if (videoId == null) {
      var request = job.request;
      final cover = job.customCover;
      if (cover != null) {
        final coverId = await _uploadCover(cover);
        check();
        request = NewVideoRequest(
          fileName: request.fileName,
          mimeType: request.mimeType,
          sizeBytes: request.sizeBytes,
          caption: request.caption,
          description: request.description,
          hashtags: request.hashtags,
          categoryId: request.categoryId,
          visibility: request.visibility,
          allowComments: request.allowComments,
          trimStartMs: request.trimStartMs,
          trimEndMs: request.trimEndMs,
          coverUploadId: coverId,
          publish: request.publish,
        );
      }
      final created = await _repo.create(request);
      videoId = created.video.id;
      target = created.upload;
      onCreated?.call(videoId);
    } else {
      target = await _repo.refreshUploadUrl(videoId);
    }
    check();

    await _transfer(
      videoId,
      target,
      job,
      cancelToken,
      (fraction) => onProgress(
        UploadProgress(UploadStage.uploading, fraction, videoId: videoId),
      ),
    );
    check();

    onProgress(UploadProgress(UploadStage.processing, 0, videoId: videoId));
    await _repo.completeUpload(videoId);
    check();

    await _waitUntilReady(
      videoId,
      cancelToken,
      (fraction) => onProgress(
        UploadProgress(UploadStage.processing, fraction, videoId: videoId),
      ),
    );
    check();

    var video = await _repo.video(videoId);
    if (job.request.publish && !video.isPublished) {
      onProgress(UploadProgress(UploadStage.publishing, 0, videoId: videoId));
      video = await _repo.publish(videoId);
    }
    onProgress(UploadProgress(UploadStage.done, 1, videoId: videoId));
    return video;
  }

  Future<void> _transfer(
    String videoId,
    UploadTarget initial,
    UploadJob job,
    CancelToken cancelToken,
    void Function(double fraction) onFraction,
  ) async {
    var target = initial;
    var attempt = 0;
    var refreshes = 0;
    while (true) {
      if (cancelToken.isCancelled) throw const UploadCancelled();
      if (target.isExpired(_now())) {
        target = await _repo.refreshUploadUrl(videoId);
        refreshes++;
      }
      onFraction(0);
      try {
        await _storage.request<Object?>(
          target.url,
          data: job.source.openRead(),
          cancelToken: cancelToken,
          onSendProgress: (sent, total) {
            final length = total > 0 ? total : job.source.length;
            if (length > 0) onFraction((sent / length).clamp(0.0, 1.0));
          },
          options: Options(
            method: target.method,
            headers: {
              Headers.contentTypeHeader: job.request.mimeType,
              Headers.contentLengthHeader: job.source.length,
              ...target.headers,
            },
          ),
        );
        onFraction(1);
        return;
      } on DioException catch (error) {
        if (CancelToken.isCancel(error) || cancelToken.isCancelled) {
          throw const UploadCancelled();
        }
        final failure = mapDioException(error);
        // 403 from storage means the signature expired.
        if (failure is ForbiddenFailure && refreshes < 2) {
          target = await _repo.refreshUploadUrl(videoId);
          refreshes++;
          continue;
        }
        if (_retryable(failure) && attempt < maxAttempts - 1) {
          await _delay(backoff(attempt));
          attempt++;
          continue;
        }
        throw failure;
      }
    }
  }

  Future<void> _waitUntilReady(
    String videoId,
    CancelToken cancelToken,
    void Function(double fraction) onFraction,
  ) async {
    var waited = Duration.zero;
    var transientErrors = 0;
    while (true) {
      if (cancelToken.isCancelled) throw const UploadCancelled();
      try {
        final status = await _repo.status(videoId);
        transientErrors = 0;
        onFraction(status.progress / 100);
        if (status.status == ProcessingStatus.ready) return;
        if (status.status == ProcessingStatus.failed) {
          throw UnknownFailure(
            message: status.error,
            code: 'VIDEO_PROCESSING_FAILED',
          );
        }
      } on AppFailure catch (failure) {
        if (!_retryable(failure) || ++transientErrors > 5) rethrow;
      }
      if (waited >= processingTimeout) throw const TimeoutFailure();
      await _delay(pollInterval);
      waited += pollInterval;
    }
  }
}
