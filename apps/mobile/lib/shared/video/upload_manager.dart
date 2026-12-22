import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/media/media_uploader.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/storage/app_preferences.dart';
import 'package:nova_app/core/utils/app_logger.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/video_repository.dart';
import 'package:nova_app/shared/video/video_uploader.dart';

/// State of the (single) background video upload.
@immutable
class UploadState {
  /// Creates a state.
  const UploadState({
    this.stage = UploadStage.idle,
    this.fraction = 0,
    this.videoId,
    this.failure,
    this.result,
    this.label,
  });

  /// Current stage.
  final UploadStage stage;

  /// 0..1 progress inside [stage].
  final double fraction;

  /// Draft id once created.
  final String? videoId;

  /// Why the upload failed.
  final AppFailure? failure;

  /// The finished video.
  final VideoView? result;

  /// Short caption of the upload for the progress chip.
  final String? label;

  /// An upload is running.
  bool get isActive => switch (stage) {
    UploadStage.preparing ||
    UploadStage.uploading ||
    UploadStage.processing ||
    UploadStage.publishing => true,
    _ => false,
  };

  /// Overall progress 0..1 across stages (transfer 0–0.7, processing 0.7–1).
  double get overall => switch (stage) {
    UploadStage.idle || UploadStage.preparing || UploadStage.cancelled => 0,
    UploadStage.uploading => fraction * 0.7,
    UploadStage.processing => 0.7 + fraction * 0.28,
    UploadStage.publishing => 0.99,
    UploadStage.done => 1,
    UploadStage.failed => fraction * 0.7,
  };
}

/// Resume record of an interrupted upload.
@immutable
class PendingUpload {
  /// Creates a record.
  const PendingUpload({
    required this.videoId,
    required this.path,
    required this.fileName,
    required this.mimeType,
    required this.sizeBytes,
    required this.publish,
    this.caption,
  });

  /// Decodes the stored JSON; `null` when malformed.
  static PendingUpload? tryParse(String? raw) {
    if (raw == null) return null;
    try {
      final json = jsonDecode(raw) as Map<String, dynamic>;
      return PendingUpload(
        videoId: json['videoId'] as String,
        path: json['path'] as String,
        fileName: json['fileName'] as String,
        mimeType: json['mimeType'] as String,
        sizeBytes: (json['sizeBytes'] as num).toInt(),
        publish: json['publish'] as bool? ?? false,
        caption: json['caption'] as String?,
      );
    } on Object {
      return null;
    }
  }

  /// Draft created on the server.
  final String videoId;

  /// Local file.
  final String path;

  /// Original file name.
  final String fileName;

  /// MIME type.
  final String mimeType;

  /// File size.
  final int sizeBytes;

  /// Publish when processing completes.
  final bool publish;

  /// Caption (display only).
  final String? caption;

  /// Encodes to JSON.
  String encode() => jsonEncode({
    'videoId': videoId,
    'path': path,
    'fileName': fileName,
    'mimeType': mimeType,
    'sizeBytes': sizeBytes,
    'publish': publish,
    'caption': ?caption,
  });
}

/// Dio for the signed storage URLs: no base URL and no auth interceptors.
final uploadDioProvider = Provider<Dio>((ref) {
  final dio = Dio(
    BaseOptions(
      validateStatus: (s) => s != null && s < 400,
      sendTimeout: const Duration(minutes: 10),
      receiveTimeout: const Duration(seconds: 60),
    ),
  );
  final adapter = ref.watch(httpClientAdapterProvider);
  if (adapter != null) dio.httpClientAdapter = adapter;
  return dio;
});

/// The uploader (overridable in tests).
final videoUploaderProvider = Provider<VideoUploader>((ref) {
  final cover = ref.watch(mediaUploaderProvider);
  return VideoUploader(
    repository: ref.watch(videoRepositoryProvider),
    storage: ref.watch(uploadDioProvider),
    uploadCover: (image) async =>
        (await cover.uploadImage(image, purpose: 'VIDEO_COVER')).uploadId,
  );
});

/// Opens a local file for resuming (overridable in tests).
final uploadSourceOpenerProvider =
    Provider<Future<UploadSource?> Function(String path)>(
      (ref) => FileUploadSource.open,
    );

/// Provider-held upload: keeps running when the create screen is closed.
class UploadManager extends Notifier<UploadState> {
  CancelToken? _token;
  UploadJob? _job;

  @override
  UploadState build() => const UploadState();

  AppPreferences get _prefs => ref.read(appPreferencesProvider);

  /// Resume record of an interrupted upload, if any.
  PendingUpload? get pending => PendingUpload.tryParse(_prefs.pendingUpload);

  /// Starts uploading [job]. Ignored while another upload is active.
  Future<void> start(UploadJob job) async {
    if (state.isActive) return;
    _job = job;
    await _run(job);
  }

  /// Retries after a failure (continues the same draft when it exists).
  Future<void> retry() async {
    final job = _job;
    if (job == null || state.isActive) return;
    final id = state.videoId ?? job.resumeVideoId;
    await _run(id == null ? job : job.resumed(id));
  }

  /// Resumes the upload recorded before the app was interrupted.
  Future<bool> resumePending() async {
    final record = pending;
    if (record == null || state.isActive) return false;
    final source = await ref.read(uploadSourceOpenerProvider)(record.path);
    if (!ref.mounted) return false;
    if (source == null) {
      await _prefs.setPendingUpload(null);
      return false;
    }
    await start(
      UploadJob(
        source: source,
        request: NewVideoRequest(
          fileName: record.fileName,
          mimeType: record.mimeType,
          sizeBytes: record.sizeBytes,
          caption: record.caption,
          publish: record.publish,
        ),
        resumeVideoId: record.videoId,
      ),
    );
    return true;
  }

  /// Drops a stored resume record the user does not want.
  Future<void> discardPending() async {
    final record = pending;
    await _prefs.setPendingUpload(null);
    if (!ref.mounted || record == null) return;
    try {
      await ref.read(videoRepositoryProvider).delete(record.videoId);
    } on AppFailure catch (failure) {
      AppLogger.debug('discard draft failed: ${failure.code}');
    }
  }

  /// Cancels the running upload and deletes its draft.
  Future<void> cancel() async {
    final token = _token;
    final id = state.videoId;
    if (token == null || !state.isActive) return;
    token.cancel('user');
    state = UploadState(stage: UploadStage.cancelled, videoId: id);
    await _prefs.setPendingUpload(null);
    if (ref.mounted && id != null) {
      try {
        await ref.read(videoRepositoryProvider).delete(id);
      } on AppFailure catch (failure) {
        AppLogger.debug('cancel cleanup failed: ${failure.code}');
      }
    }
  }

  /// Clears a finished / failed / cancelled state.
  void dismiss() {
    if (state.isActive) return;
    _job = null;
    state = const UploadState();
  }

  Future<void> _run(UploadJob job) async {
    final token = CancelToken();
    _token = token;
    final label = job.request.caption;
    state = UploadState(
      stage: UploadStage.preparing,
      videoId: job.resumeVideoId,
      label: label,
    );
    try {
      final video = await ref
          .read(videoUploaderProvider)
          .run(
            job,
            cancelToken: token,
            onCreated: (id) {
              if (ref.mounted) unawaited(_remember(job, id));
            },
            onProgress: (progress) {
              if (!ref.mounted || token.isCancelled) return;
              state = UploadState(
                stage: progress.stage,
                fraction: progress.fraction,
                videoId: progress.videoId,
                label: label,
              );
            },
          );
      if (!ref.mounted) return;
      await _prefs.setPendingUpload(null);
      if (!ref.mounted) return;
      state = UploadState(
        stage: UploadStage.done,
        fraction: 1,
        videoId: video.id,
        result: video,
        label: label,
      );
    } on UploadCancelled {
      if (ref.mounted && state.stage != UploadStage.cancelled) {
        state = UploadState(stage: UploadStage.cancelled, label: label);
      }
    } on AppFailure catch (failure) {
      if (!ref.mounted || token.isCancelled) return;
      state = UploadState(
        stage: UploadStage.failed,
        fraction: state.fraction,
        videoId: state.videoId,
        failure: failure,
        label: label,
      );
    }
  }

  Future<void> _remember(UploadJob job, String videoId) =>
      _prefs.setPendingUpload(
        PendingUpload(
          videoId: videoId,
          path: job.source.path,
          fileName: job.request.fileName,
          mimeType: job.request.mimeType,
          sizeBytes: job.request.sizeBytes,
          publish: job.request.publish,
          caption: job.request.caption,
        ).encode(),
      );
}

/// The app-wide upload manager.
final uploadManagerProvider = NotifierProvider<UploadManager, UploadState>(
  UploadManager.new,
);
