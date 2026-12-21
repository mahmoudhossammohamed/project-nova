import 'package:flutter/foundation.dart';
import 'package:nova_app/shared/models/video_view.dart';

/// Server-side processing state (`processingStatus`).
enum ProcessingStatus {
  /// Draft created, bytes not uploaded yet.
  pendingUpload,

  /// Bytes uploaded, waiting for the worker.
  uploaded,

  /// Worker is transcoding.
  processing,

  /// Playable.
  ready,

  /// Processing failed (retryable).
  failed,

  /// The file itself is unacceptable (corrupt, unsupported, too long);
  /// re-uploading the same file cannot succeed.
  rejected;

  /// Decodes the contract value (`READY`, `PENDING_UPLOAD`, …). Unknown
  /// values map to [processing] so polling simply continues. `QUEUED` (job
  /// accepted, waiting for a worker) is presented as [uploaded].
  static ProcessingStatus parse(String? value) => switch (value) {
    'PENDING_UPLOAD' => pendingUpload,
    'UPLOADED' || 'QUEUED' => uploaded,
    'READY' => ready,
    'FAILED' => failed,
    'REJECTED' => rejected,
    _ => processing,
  };

  /// Terminal states stop polling.
  bool get isTerminal => this == ready || this == failed || this == rejected;

  /// Processing ended without a playable video.
  bool get isFailure => this == failed || this == rejected;
}

/// `GET /videos/:id/status`.
@immutable
class VideoStatus {
  /// Creates a status.
  const VideoStatus({required this.status, this.progress = 0, this.error});

  /// Decodes the API JSON.
  factory VideoStatus.fromJson(Map<String, dynamic> json) => VideoStatus(
    status: ProcessingStatus.parse(json['processingStatus'] as String?),
    progress: ((json['progress'] as num?)?.toInt() ?? 0).clamp(0, 100),
    error: json['error'] as String?,
  );

  /// Processing state.
  final ProcessingStatus status;

  /// 0..100.
  final int progress;

  /// Failure reason when [status] is `failed`.
  final String? error;
}

/// `UploadTarget`: a signed, direct-to-storage upload.
@immutable
class UploadTarget {
  /// Creates a target.
  const UploadTarget({
    required this.uploadId,
    required this.url,
    this.key = '',
    this.method = 'PUT',
    this.headers = const {},
    this.expiresAt,
  });

  /// Decodes the API JSON.
  factory UploadTarget.fromJson(Map<String, dynamic> json) => UploadTarget(
    uploadId: json['uploadId'] as String,
    key: (json['key'] as String?) ?? '',
    url: json['url'] as String,
    method: (json['method'] as String?) ?? 'PUT',
    headers: {
      for (final entry
          in ((json['headers'] as Map<String, dynamic>?) ?? const {}).entries)
        entry.key: '${entry.value}',
    },
    expiresAt: DateTime.tryParse((json['expiresAt'] as String?) ?? ''),
  );

  /// Media asset id (used by `POST /uploads/:id/complete`).
  final String uploadId;

  /// Storage key.
  final String key;

  /// Absolute signed URL.
  final String url;

  /// HTTP method (always `PUT`).
  final String method;

  /// Headers that are part of the signature (e.g. `Content-Type`).
  final Map<String, String> headers;

  /// When the URL stops working.
  final DateTime? expiresAt;

  /// The signed URL is (about to be) invalid; [skew] covers clock drift and
  /// the time the transfer needs to start.
  bool isExpired(DateTime now, {Duration skew = const Duration(seconds: 15)}) =>
      expiresAt != null && !now.isBefore(expiresAt!.subtract(skew));
}

/// A freshly created draft video together with where to upload its bytes
/// (`POST /videos` → `201`).
@immutable
class CreatedVideo {
  /// Creates the pair.
  const CreatedVideo({required this.video, required this.upload});

  /// The draft (`PENDING_UPLOAD`).
  final VideoView video;

  /// Where to `PUT` the file.
  final UploadTarget upload;
}

/// Playback helpers kept out of the generated model.
extension VideoPlaybackX on VideoPlayback {
  /// Something can be played.
  bool get isPlayable => hlsUrl != null || mp4Url != null;

  /// Width / height (server value, else derived from the pixel size);
  /// `null` when unknown.
  double? get resolvedAspectRatio {
    final ratio = aspectRatio;
    if (ratio != null && ratio > 0) return ratio;
    final w = width;
    final h = height;
    if (w != null && h != null && w > 0 && h > 0) return w / h;
    return null;
  }
}
