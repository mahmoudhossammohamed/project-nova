import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/error_mapper.dart';
import 'package:nova_app/core/network/network_providers.dart';

/// Upload purposes of `POST /uploads` used by messaging and stories.
abstract final class UploadPurposes {
  /// Private chat image.
  static const chatImage = 'CHAT_IMAGE';

  /// Private chat video.
  static const chatVideo = 'CHAT_VIDEO';

  /// Story image or video.
  static const storyMedia = 'STORY_MEDIA';
}

/// Streams a local file to storage following `docs/api/API_CONTRACT.md` §3.4:
/// `POST /uploads` → `PUT <signed url>` (with progress) →
/// `POST /uploads/:id/complete`.
///
/// Unlike the byte-based avatar/cover uploader this streams from disk, so
/// videos of hundreds of MB never sit in memory.
class FileUploadService {
  /// Creates the service. [storageDio] performs the pre-signed `PUT` and
  /// must not add the API's bearer token.
  FileUploadService({required ApiClient api, required Dio storageDio})
    : _api = api,
      _storage = storageDio;

  final ApiClient _api;
  final Dio _storage;

  /// Uploads [path]; returns the completed upload id. [onProgress] receives
  /// `0..1` of the bytes sent. Throws an [AppFailure].
  Future<String> upload({
    required String path,
    required String mimeType,
    required String purpose,
    String? fileName,
    void Function(double progress)? onProgress,
    CancelToken? cancelToken,
  }) async {
    final file = File(path);
    final size = await file.length();
    final target = asJsonObject(
      await _api.post(
        '/uploads',
        data: {
          'purpose': purpose,
          'mimeType': mimeType,
          'sizeBytes': size,
          'fileName': ?fileName,
        },
        cancelToken: cancelToken,
      ),
    );
    final uploadId = target['uploadId'] as String;
    final headers = <String, Object?>{
      for (final entry
          in (target['headers'] as Map<String, dynamic>? ?? const {}).entries)
        entry.key: entry.value,
    };
    try {
      await _storage.request<Object?>(
        target['url'] as String,
        data: file.openRead(),
        cancelToken: cancelToken,
        onSendProgress: (sent, total) {
          if (onProgress != null && total > 0) onProgress(sent / total);
        },
        options: Options(
          method: (target['method'] as String?) ?? 'PUT',
          headers: {
            Headers.contentTypeHeader: mimeType,
            Headers.contentLengthHeader: size,
            ...headers,
          },
        ),
      );
    } on DioException catch (error) {
      throw mapDioException(error);
    }
    await _api.post('/uploads/$uploadId/complete', cancelToken: cancelToken);
    onProgress?.call(1);
    return uploadId;
  }
}

/// Uploader bound to the app's API client and (test-overridable) transport.
final fileUploadServiceProvider = Provider<FileUploadService>((ref) {
  final storage = Dio(BaseOptions(validateStatus: (s) => s != null && s < 400));
  final adapter = ref.watch(httpClientAdapterProvider);
  if (adapter != null) storage.httpClientAdapter = adapter;
  return FileUploadService(
    api: ref.watch(apiClientProvider),
    storageDio: storage,
  );
});
