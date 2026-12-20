import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:nova_app/shared/video/video_uploader.dart';

/// Where the video comes from.
enum VideoPickSource {
  /// The photo library.
  gallery,

  /// The system camera (video capture).
  camera,
}

/// A video chosen by the viewer.
class PickedVideo {
  /// Creates the value.
  const PickedVideo({
    required this.source,
    required this.fileName,
    required this.mimeType,
  });

  /// File on disk.
  final UploadSource source;

  /// File name.
  final String fileName;

  /// MIME type.
  final String mimeType;
}

/// Picking failed because the OS denied access.
class PickerPermissionDenied implements Exception {
  /// Creates the exception.
  const PickerPermissionDenied({required this.camera});

  /// Camera (true) or photo library (false) permission.
  final bool camera;
}

/// Picks videos (overridable in tests; the real one needs a device).
abstract interface class VideoPickerService {
  /// Returns `null` when the viewer cancelled. Throws
  /// [PickerPermissionDenied].
  Future<PickedVideo?> pick(VideoPickSource source, {Duration? maxDuration});
}

/// [VideoPickerService] over `image_picker`.
///
/// The system recorder/picker handles permissions and UI, so the app needs no
/// `camera` plugin and no runtime-permission package (see
/// `docs/development/MOBILE_DEVELOPMENT.md`).
class PluginVideoPickerService implements VideoPickerService {
  /// Creates the service.
  PluginVideoPickerService([ImagePicker? picker])
    : _picker = picker ?? ImagePicker();

  final ImagePicker _picker;

  @override
  Future<PickedVideo?> pick(
    VideoPickSource source, {
    Duration? maxDuration,
  }) async {
    final XFile? file;
    try {
      file = await _picker.pickVideo(
        source: source == VideoPickSource.camera
            ? ImageSource.camera
            : ImageSource.gallery,
        maxDuration: maxDuration,
      );
    } on PlatformException catch (error) {
      if (error.code == 'camera_access_denied' ||
          error.code == 'photo_access_denied') {
        throw PickerPermissionDenied(
          camera: error.code == 'camera_access_denied',
        );
      }
      rethrow;
    }
    if (file == null) return null;
    final length = await file.length();
    return PickedVideo(
      source: FileUploadSource(file.path, length),
      fileName: file.name.isEmpty ? 'video.mp4' : file.name,
      mimeType: mimeOf(file.name, file.mimeType),
    );
  }

  /// Best MIME type for a picked file.
  static String mimeOf(String name, String? declared) {
    if (declared != null && declared.startsWith('video/')) return declared;
    final lower = name.toLowerCase();
    if (lower.endsWith('.mov')) return 'video/quicktime';
    if (lower.endsWith('.webm')) return 'video/webm';
    return 'video/mp4';
  }
}

/// The video picker.
final videoPickerProvider = Provider<VideoPickerService>(
  (ref) => PluginVideoPickerService(),
);
