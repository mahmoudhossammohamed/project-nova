/// Accumulates how long a video was actually watched so the feed can report
/// `POST /videos/:id/views { watchedMs, completed }` once per viewing.
///
/// Pure Dart with an injectable clock; the feed calls [play] / [pause] when
/// the player starts / stops and [looped] when playback wrapped around.
class ViewTracker {
  /// Creates a tracker for [videoId].
  ViewTracker(this.videoId, {DateTime Function()? now, this.videoLength})
    : _now = now ?? DateTime.now;

  /// Minimum watch time that counts as a view.
  static const Duration minimumWatch = Duration(seconds: 1);

  /// Share of the clip that counts as "completed".
  static const double completionRatio = 0.9;

  /// Tracked video.
  final String videoId;

  /// Clip length when known (enables the 90 % completion rule).
  Duration? videoLength;

  final DateTime Function() _now;
  Duration _watched = Duration.zero;
  DateTime? _playingSince;
  bool _looped = false;

  /// Playback started or resumed.
  void play() => _playingSince ??= _now();

  /// Playback paused, the page was left or the app went to the background.
  void pause() {
    final since = _playingSince;
    if (since == null) return;
    _watched += _now().difference(since);
    _playingSince = null;
  }

  /// Playback reached the end and wrapped around (looping).
  void looped() => _looped = true;

  /// Total watch time so far (including the running interval).
  Duration get watched {
    final since = _playingSince;
    return since == null ? _watched : _watched + _now().difference(since);
  }

  /// Whether the viewer watched (nearly) all of the clip.
  bool get completed {
    if (_looped) return true;
    final length = videoLength;
    if (length == null || length <= Duration.zero) return false;
    return watched.inMilliseconds >= length.inMilliseconds * completionRatio;
  }

  /// Worth reporting.
  bool get shouldReport => watched >= minimumWatch;
}
