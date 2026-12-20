import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

/// A photo or video chosen on this device.
class PickedLocalMedia {
  /// Creates the descriptor.
  const PickedLocalMedia({
    required this.path,
    required this.mimeType,
    required this.isVideo,
    this.fileName,
  });

  /// File on disk (copied to the app cache by the plugin).
  final String path;

  /// MIME type.
  final String mimeType;

  /// True for videos.
  final bool isVideo;

  /// Original file name.
  final String? fileName;
}

/// Where the media comes from.
enum LocalMediaSource {
  /// Photo library.
  gallery,

  /// Device camera.
  camera,
}

/// File-based picker for chat and stories (the avatar/cover picker keeps
/// bytes in memory, which is unsuitable for videos). Replaced by a fake in
/// tests.
abstract interface class LocalMediaPicker {
  /// One image; `null` when cancelled.
  Future<PickedLocalMedia?> pickImage(LocalMediaSource source);

  /// One video; `null` when cancelled.
  Future<PickedLocalMedia?> pickVideo(LocalMediaSource source);
}

/// [LocalMediaPicker] backed by `image_picker`.
class PluginLocalMediaPicker implements LocalMediaPicker {
  /// Creates the picker.
  PluginLocalMediaPicker([ImagePicker? picker])
    : _picker = picker ?? ImagePicker();

  final ImagePicker _picker;

  ImageSource _source(LocalMediaSource source) =>
      source == LocalMediaSource.camera
      ? ImageSource.camera
      : ImageSource.gallery;

  @override
  Future<PickedLocalMedia?> pickImage(LocalMediaSource source) async {
    final file = await _picker.pickImage(
      source: _source(source),
      maxWidth: 2048,
      maxHeight: 2048,
      imageQuality: 88,
    );
    if (file == null) return null;
    return PickedLocalMedia(
      path: file.path,
      mimeType: mimeTypeOfPath(
        file.name,
        video: false,
        declared: file.mimeType,
      ),
      isVideo: false,
      fileName: file.name,
    );
  }

  @override
  Future<PickedLocalMedia?> pickVideo(LocalMediaSource source) async {
    final file = await _picker.pickVideo(
      source: _source(source),
      maxDuration: const Duration(minutes: 3),
    );
    if (file == null) return null;
    return PickedLocalMedia(
      path: file.path,
      mimeType: mimeTypeOfPath(file.name, video: true, declared: file.mimeType),
      isVideo: true,
      fileName: file.name,
    );
  }
}

/// Best-effort MIME type from a file name (`declared` wins when it matches
/// the expected family).
String mimeTypeOfPath(String name, {required bool video, String? declared}) {
  final family = video ? 'video/' : 'image/';
  if (declared != null && declared.startsWith(family)) return declared;
  final lower = name.toLowerCase();
  if (video) {
    if (lower.endsWith('.mov')) return 'video/quicktime';
    if (lower.endsWith('.webm')) return 'video/webm';
    return 'video/mp4';
  }
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

/// The media picker (override in tests).
final localMediaPickerProvider = Provider<LocalMediaPicker>(
  (ref) => PluginLocalMediaPicker(),
);
