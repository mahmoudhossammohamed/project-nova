/// Pure timing logic of the story viewer (no widgets, no real clock), so it
/// is testable with a manual clock: segment progress, pause/resume while the
/// user holds the screen, and tapping to the next/previous story.
class StoryTimeline {
  /// Creates a timeline of [count] stories starting at [index].
  StoryTimeline({
    required this.count,
    this.index = 0,
    this.imageDuration = const Duration(seconds: 5),
  }) : assert(count > 0, 'a timeline needs at least one story');

  /// Number of stories.
  final int count;

  /// Display time of an image.
  final Duration imageDuration;

  /// Current story.
  int index;

  Duration _elapsed = Duration.zero;
  Duration _duration = const Duration(seconds: 5);
  bool _paused = false;

  /// True while held.
  bool get isPaused => _paused;

  /// Length of the current story.
  Duration get duration => _duration;

  /// Time already shown of the current story.
  Duration get elapsed => _elapsed;

  /// Progress `0..1` of the current story.
  double get progress => _duration == Duration.zero
      ? 0
      : (_elapsed.inMicroseconds / _duration.inMicroseconds).clamp(0, 1);

  /// Progress of segment [i]: full before the current one, empty after.
  double segmentProgress(int i) => i < index ? 1 : (i == index ? progress : 0);

  /// Starts story [index] lasting [length] (an image's [imageDuration] or a
  /// video's real duration).
  void start({Duration? length}) {
    _elapsed = Duration.zero;
    _duration = length ?? imageDuration;
    _paused = false;
  }

  /// Updates the length once a video reports its duration.
  void setDuration(Duration length) {
    if (length > Duration.zero) _duration = length;
  }

  /// Holds the progress.
  void pause() => _paused = true;

  /// Continues.
  void resume() => _paused = false;

  /// Advances the clock by [delta]. Returns `true` when the current story
  /// has just finished (the caller then calls [next]).
  bool tick(Duration delta) {
    if (_paused) return false;
    _elapsed += delta;
    if (_elapsed >= _duration) {
      _elapsed = _duration;
      return true;
    }
    return false;
  }

  /// Moves to the next story. Returns `false` after the last one (the viewer
  /// should close / go to the next user).
  bool next() {
    if (index + 1 >= count) return false;
    index++;
    start();
    return true;
  }

  /// Moves to the previous story; on the first story (or when more than
  /// 2 s into a story) restarts the current one.
  void previous() {
    if (index > 0 && _elapsed < const Duration(seconds: 2)) {
      index--;
    }
    start();
  }
}
