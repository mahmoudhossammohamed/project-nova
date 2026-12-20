import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/error_mapper.dart';
import 'package:nova_app/core/network/network_providers.dart';

/// An image chosen by the user, already read into memory.
class PickedImage {
  /// Creates a picked image.
  const PickedImage({
    required this.bytes,
    required this.mimeType,
    required this.fileName,
  });

  /// Raw file content.
  final Uint8List bytes;

  /// `image/jpeg`, `image/png` or `image/webp`.
  final String mimeType;

  /// Original file name (used by the API for display only).
  final String fileName;

  /// Size in bytes.
  int get sizeBytes => bytes.length;
}

/// Lets the user pick images; replaced by a fake in tests.
abstract interface class ImagePickerService {
  /// One image from the gallery (`null` when cancelled).
  Future<PickedImage?> pickImage();

  /// Several images from the gallery (empty when cancelled).
  Future<List<PickedImage>> pickImages({int limit});
}

/// [ImagePickerService] backed by the `image_picker` plugin.
class PluginImagePickerService implements ImagePickerService {
  /// Creates the service.
  PluginImagePickerService([ImagePicker? picker])
    : _picker = picker ?? ImagePicker();

  final ImagePicker _picker;

  @override
  Future<PickedImage?> pickImage() async {
    final file = await _picker.pickImage(
      source: ImageSource.gallery,
      maxWidth: 2048,
      maxHeight: 2048,
      imageQuality: 88,
    );
    return file == null ? null : _read(file);
  }

  @override
  Future<List<PickedImage>> pickImages({int limit = 10}) async {
    final files = await _picker.pickMultiImage(
      maxWidth: 2048,
      maxHeight: 2048,
      imageQuality: 88,
      limit: limit,
    );
    return [for (final file in files.take(limit)) await _read(file)];
  }

  Future<PickedImage> _read(XFile file) async => PickedImage(
    bytes: await file.readAsBytes(),
    mimeType: _mimeOf(file),
    fileName: file.name,
  );

  static String _mimeOf(XFile file) {
    final declared = file.mimeType;
    if (declared != null && declared.startsWith('image/')) return declared;
    final name = file.name.toLowerCase();
    if (name.endsWith('.png')) return 'image/png';
    if (name.endsWith('.webp')) return 'image/webp';
    return 'image/jpeg';
  }
}

/// The image picker (override in tests).
final imagePickerServiceProvider = Provider<ImagePickerService>(
  (ref) => PluginImagePickerService(),
);

/// Result of a finished upload.
class UploadedMedia {
  /// Creates the result.
  const UploadedMedia({required this.uploadId});

  /// Id to hand to the endpoint that claims the asset
  /// (`PUT /me/avatar`, `imageUploadIds`, …).
  final String uploadId;
}

/// Direct-to-storage upload flow of `docs/api/API_CONTRACT.md` §3.4:
/// `POST /uploads` → `PUT <signed url>` → `POST /uploads/:id/complete`.
class MediaUploader {
  /// Creates an uploader. [storageDio] performs the signed `PUT`; it must
  /// not carry the API's bearer interceptor (the URL is pre-signed).
  MediaUploader({required ApiClient api, required Dio storageDio})
    : _api = api,
      _storage = storageDio;

  final ApiClient _api;
  final Dio _storage;

  /// Uploads [image] for [purpose] (`AVATAR`, `PROFILE_COVER`,
  /// `PROJECT_IMAGE`, …).
  Future<UploadedMedia> uploadImage(
    PickedImage image, {
    required String purpose,
  }) async {
    final target = asJsonObject(
      await _api.post(
        '/uploads',
        data: {
          'purpose': purpose,
          'mimeType': image.mimeType,
          'sizeBytes': image.sizeBytes,
          'fileName': image.fileName,
        },
      ),
    );
    final uploadId = target['uploadId'] as String;
    final signedHeaders = <String, Object?>{
      for (final entry
          in (target['headers'] as Map<String, dynamic>? ?? const {}).entries)
        entry.key: entry.value,
    };
    try {
      await _storage.put<Object?>(
        target['url'] as String,
        data: image.bytes,
        options: Options(
          method: (target['method'] as String?) ?? 'PUT',
          headers: {
            Headers.contentTypeHeader: image.mimeType,
            Headers.contentLengthHeader: image.sizeBytes,
            ...signedHeaders,
          },
        ),
      );
    } on DioException catch (error) {
      throw mapDioException(error);
    }
    await _api.post('/uploads/$uploadId/complete');
    return UploadedMedia(uploadId: uploadId);
  }

  /// Best-effort cleanup of an upload that will not be used.
  Future<void> discard(String uploadId) async {
    try {
      await _api.delete('/uploads/$uploadId');
    } on AppFailure {
      // Cleanup only; the server expires unclaimed uploads.
    }
  }
}

/// Uploader wired to the app's API client and (test-overridable) transport.
final mediaUploaderProvider = Provider<MediaUploader>((ref) {
  final storage = Dio(BaseOptions(validateStatus: (s) => s != null && s < 400));
  final adapter = ref.watch(httpClientAdapterProvider);
  if (adapter != null) storage.httpClientAdapter = adapter;
  return MediaUploader(api: ref.watch(apiClientProvider), storageDio: storage);
});
