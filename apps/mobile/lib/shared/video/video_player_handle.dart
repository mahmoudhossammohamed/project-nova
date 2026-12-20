import 'dart:async';
import 'dart:io';

import 'package:flutter/widgets.dart';
import 'package:nova_app/shared/video/player_handle.dart';
import 'package:video_player/video_player.dart';

/// [PlayerHandle] backed by the `video_player` plugin (ExoPlayer on Android,
/// AVPlayer on iOS – both play HLS natively).
class VideoPlayerHandle extends ValueNotifier<PlayerSnapshot>
    implements PlayerHandle {
  /// Creates a handle for [source]; nothing is loaded until [initialize].
  VideoPlayerHandle(PlayerSource source)
    : _controller = source.isFile
          ? VideoPlayerController.file(
              File(source.location),
              videoPlayerOptions: VideoPlayerOptions(),
            )
          : VideoPlayerController.networkUrl(
              Uri.parse(source.location),
              formatHint: source.isHls ? VideoFormat.hls : null,
              videoPlayerOptions: VideoPlayerOptions(),
            ),
      super(PlayerSnapshot.idle);

  final VideoPlayerController _controller;
  bool _disposed = false;

  @override
  Future<void> initialize() async {
    try {
      _controller.addListener(_sync);
      await _controller.initialize();
      _sync();
    } on Object {
      if (!_disposed) value = value.copyWith(hasError: true);
      rethrow;
    }
  }

  void _sync() {
    if (_disposed) return;
    final v = _controller.value;
    final buffered = v.buffered.isEmpty ? Duration.zero : v.buffered.last.end;
    value = PlayerSnapshot(
      isInitialized: v.isInitialized,
      isPlaying: v.isPlaying,
      isBuffering: v.isBuffering,
      position: v.position,
      duration: v.duration,
      buffered: buffered,
      aspectRatio: v.isInitialized && v.aspectRatio > 0 ? v.aspectRatio : null,
      hasError: v.hasError,
    );
  }

  @override
  Future<void> play() => _controller.play();

  @override
  Future<void> pause() => _controller.pause();

  @override
  Future<void> seekTo(Duration position) => _controller.seekTo(position);

  @override
  Future<void> setLooping({required bool looping}) =>
      _controller.setLooping(looping);

  @override
  Future<void> setVolume(double volume) => _controller.setVolume(volume);

  @override
  Widget buildSurface() => VideoPlayer(_controller);

  @override
  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    _controller.removeListener(_sync);
    unawaited(_controller.dispose());
    super.dispose();
  }
}
