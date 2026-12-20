import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

/// Where a player reads its media from.
@immutable
class PlayerSource {
  /// A remote stream; [isHls] selects the HLS pipeline of the platform player.
  const PlayerSource.network(this.location, {this.isHls = false})
    : isFile = false;

  /// A file on this device (preview in the create flow).
  const PlayerSource.file(this.location) : isHls = false, isFile = true;

  /// URL or file path.
  final String location;

  /// `location` is an HLS playlist.
  final bool isHls;

  /// `location` is a local path.
  final bool isFile;

  @override
  bool operator ==(Object other) =>
      other is PlayerSource &&
      other.location == location &&
      other.isHls == isHls &&
      other.isFile == isFile;

  @override
  int get hashCode => Object.hash(location, isHls, isFile);
}

/// Immutable view of a player's state; independent of the plugin.
@immutable
class PlayerSnapshot {
  /// Creates a snapshot.
  const PlayerSnapshot({
    this.isInitialized = false,
    this.isPlaying = false,
    this.isBuffering = false,
    this.position = Duration.zero,
    this.duration = Duration.zero,
    this.buffered = Duration.zero,
    this.aspectRatio,
    this.hasError = false,
  });

  /// Before `initialize()` finished.
  static const idle = PlayerSnapshot();

  /// A frame can be shown.
  final bool isInitialized;

  /// Currently playing.
  final bool isPlaying;

  /// Waiting for data.
  final bool isBuffering;

  /// Playback position.
  final Duration position;

  /// Media length (zero until known).
  final Duration duration;

  /// Furthest buffered position.
  final Duration buffered;

  /// Video width / height once known.
  final double? aspectRatio;

  /// Initialisation or playback failed.
  final bool hasError;

  /// Copy with changes.
  PlayerSnapshot copyWith({
    bool? isInitialized,
    bool? isPlaying,
    bool? isBuffering,
    Duration? position,
    Duration? duration,
    Duration? buffered,
    double? aspectRatio,
    bool? hasError,
  }) => PlayerSnapshot(
    isInitialized: isInitialized ?? this.isInitialized,
    isPlaying: isPlaying ?? this.isPlaying,
    isBuffering: isBuffering ?? this.isBuffering,
    position: position ?? this.position,
    duration: duration ?? this.duration,
    buffered: buffered ?? this.buffered,
    aspectRatio: aspectRatio ?? this.aspectRatio,
    hasError: hasError ?? this.hasError,
  );

  @override
  bool operator ==(Object other) =>
      other is PlayerSnapshot &&
      other.isInitialized == isInitialized &&
      other.isPlaying == isPlaying &&
      other.isBuffering == isBuffering &&
      other.position == position &&
      other.duration == duration &&
      other.buffered == buffered &&
      other.aspectRatio == aspectRatio &&
      other.hasError == hasError;

  @override
  int get hashCode => Object.hash(
    isInitialized,
    isPlaying,
    isBuffering,
    position,
    duration,
    buffered,
    aspectRatio,
    hasError,
  );
}

/// The minimal player surface the app needs – an interface over
/// `VideoPlayerController` so pooling, trimming and the feed can be unit
/// tested without the plugin. Production: `VideoPlayerHandle`.
abstract interface class PlayerHandle
    implements ValueListenable<PlayerSnapshot> {
  /// Prepares the media. Must complete (or throw) exactly once.
  Future<void> initialize();

  /// Starts / resumes playback.
  Future<void> play();

  /// Pauses playback.
  Future<void> pause();

  /// Seeks to [position].
  Future<void> seekTo(Duration position);

  /// Loops at the end when true.
  Future<void> setLooping({required bool looping});

  /// 0 = muted … 1 = full volume.
  Future<void> setVolume(double volume);

  /// The video texture (fills its parent; sized by the caller).
  Widget buildSurface();

  /// Releases native resources. Never use the handle afterwards.
  Future<void> dispose();
}

/// Creates the handle for [source].
typedef PlayerHandleFactory = PlayerHandle Function(PlayerSource source);
