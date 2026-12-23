import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:nova_app/core/utils/app_logger.dart';
import 'package:nova_app/shared/video/player_handle.dart';

/// What the pool should hold for one video: [sources] in order of preference
/// (typically HLS first, MP4 as the fallback when HLS fails to start).
@immutable
class PoolRequest {
  /// Creates a request.
  const PoolRequest({required this.id, required this.sources});

  /// Video id.
  final String id;

  /// Candidate sources, best first. May be empty (not playable).
  final List<PlayerSource> sources;
}

/// One pooled player. Stable across source fallbacks: listeners attach to
/// the [PooledPlayer] (a [ValueListenable] of [PlayerSnapshot]) and never to
/// the underlying handle, which is swapped when HLS fails and MP4 is tried.
class PooledPlayer extends ChangeNotifier
    implements ValueListenable<PlayerSnapshot> {
  PooledPlayer._(this.id, this._sources, this._factory, this._volume);

  /// Video id this player belongs to.
  final String id;

  final List<PlayerSource> _sources;
  final PlayerHandleFactory _factory;
  double _volume;

  PlayerHandle? _handle;
  PlayerSnapshot _value = PlayerSnapshot.idle;
  bool _wantsPlay = false;
  bool _disposed = false;
  bool _started = false;
  Future<void>? _initFuture;

  /// Latest snapshot.
  @override
  PlayerSnapshot get value => _value;

  /// Completes when initialisation finished (successfully or not).
  Future<void> get settled => _initFuture ?? Future<void>.value();

  /// Disposed by the pool; do not use any more.
  bool get isDisposed => _disposed;

  /// Initialisation was started.
  bool get hasStarted => _started;

  /// Whether playback is requested (even while still loading).
  bool get wantsPlay => _wantsPlay;

  /// The surface of the current handle (an empty box until initialised).
  Widget buildSurface() => _handle?.buildSurface() ?? const SizedBox.shrink();

  void _setValue(PlayerSnapshot snapshot) {
    if (_disposed || snapshot == _value) return;
    _value = snapshot;
    notifyListeners();
  }

  /// Disposes each handle at most once (release can race a running init).
  final Set<PlayerHandle> _disposedHandles = {};

  Future<void> _disposeHandle(PlayerHandle handle) async {
    if (_disposedHandles.add(handle)) await handle.dispose();
  }

  Future<void> _start() => _initFuture ??= _initialize();

  Future<void> _initialize() async {
    _started = true;
    if (_sources.isEmpty) {
      _setValue(_value.copyWith(hasError: true));
      return;
    }
    for (final source in _sources) {
      if (_disposed) return;
      final handle = _factory(source);
      void listener() {
        if (_handle == handle) _setValue(handle.value);
      }

      _handle = handle;
      handle.addListener(listener);
      try {
        await handle.initialize();
        if (_disposed) {
          handle.removeListener(listener);
          await _disposeHandle(handle);
          return;
        }
        await handle.setLooping(looping: true);
        await handle.setVolume(_volume);
        _setValue(handle.value.copyWith(hasError: false));
        if (_wantsPlay) await handle.play();
        return;
      } on Object catch (error) {
        AppLogger.error('player init failed', error: error);
        handle.removeListener(listener);
        if (_handle == handle) _handle = null;
        await _disposeHandle(handle);
      }
    }
    _setValue(_value.copyWith(hasError: true));
  }

  /// Starts (true) or pauses (false) playback; remembered until the player
  /// is initialised.
  Future<void> setPlaying({required bool playing}) async {
    _wantsPlay = playing;
    final handle = _handle;
    if (_disposed || handle == null || !_value.isInitialized) return;
    if (playing) {
      await handle.play();
    } else {
      await handle.pause();
    }
  }

  /// Seeks when ready.
  Future<void> seekTo(Duration position) async {
    final handle = _handle;
    if (_disposed || handle == null || !_value.isInitialized) return;
    await handle.seekTo(position);
  }

  Future<void> _setVolume(double volume) async {
    _volume = volume;
    final handle = _handle;
    if (_disposed || handle == null || !_value.isInitialized) return;
    await handle.setVolume(volume);
  }

  Future<void> _retry() async {
    if (_disposed) return;
    final failed = _handle;
    _handle = null;
    if (failed != null) unawaited(_disposeHandle(failed));
    _initFuture = null;
    _started = false;
    _setValue(PlayerSnapshot.idle);
    await _start();
  }

  Future<void> _release() async {
    if (_disposed) return;
    _disposed = true;
    final handle = _handle;
    _handle = null;
    if (handle != null) await _disposeHandle(handle);
    super.dispose();
  }
}

/// Keeps at most [maxPlayers] native players alive.
///
/// The feed tells the pool which videos matter ([updateWindow]: current first,
/// then neighbours in priority order); everything else is disposed
/// immediately, existing players are reused, and only the **current** video
/// is initialised right away – neighbours wait until it is ready (or failed)
/// so the network and decoders are never flooded.
///
/// Depends only on [PlayerHandle], so it is unit-testable without the plugin.
class VideoControllerPool {
  /// Creates a pool that builds handles with [factory].
  VideoControllerPool({
    required this._factory,
    this.maxPlayers = 3,
    this._muted = false,
  }) : assert(maxPlayers >= 1, 'maxPlayers must be positive');

  /// Hard cap of simultaneously held players.
  final int maxPlayers;

  final PlayerHandleFactory _factory;
  final Map<String, PooledPlayer> _players = {};
  bool _muted;
  bool _disposed = false;

  /// Ids currently held.
  Set<String> get ids => _players.keys.toSet();

  /// Number of players held.
  int get length => _players.length;

  /// The player for [id], if held.
  PooledPlayer? operator [](String id) => _players[id];

  /// Whether audio is muted.
  bool get muted => _muted;

  /// Applies the target window. [ordered] lists the wanted videos by
  /// priority: index 0 is the current video; the pool keeps the first
  /// [maxPlayers] and disposes everything else.
  void updateWindow(List<PoolRequest> ordered) {
    if (_disposed) return;
    final wanted = ordered.take(maxPlayers).toList();
    final wantedIds = wanted.map((r) => r.id).toSet();

    for (final id in _players.keys.toList()) {
      if (!wantedIds.contains(id)) {
        unawaited(_players.remove(id)!._release());
      }
    }
    for (final request in wanted) {
      final held = _players[request.id];
      // A player that failed on old (expired) links starts over on new ones.
      if (held != null &&
          held.value.hasError &&
          !listEquals(held._sources, request.sources)) {
        unawaited(_players.remove(request.id)!._release());
      }
      _players.putIfAbsent(
        request.id,
        () => PooledPlayer._(
          request.id,
          request.sources,
          _factory,
          _muted ? 0 : 1,
        ),
      );
    }
    if (wanted.isEmpty) return;

    final primary = _players[wanted.first.id]!;
    unawaited(primary._start());
    for (final request in wanted.skip(1)) {
      final player = _players[request.id]!;
      if (player.hasStarted) continue;
      unawaited(
        primary.settled.then((_) {
          if (!_disposed && !player.isDisposed) return player._start();
        }),
      );
    }
  }

  /// Makes [id] the only playing video (or pauses everything when `null`).
  void playOnly(String? id) {
    for (final player in _players.values) {
      unawaited(player.setPlaying(playing: player.id == id));
    }
  }

  /// Pauses every player (app in background, tab hidden, route covered).
  void pauseAll() {
    for (final player in _players.values) {
      unawaited(player.setPlaying(playing: false));
    }
  }

  /// Retries a failed initialisation.
  Future<void> retry(String id) async => _players[id]?._retry();

  /// Retries every failed player (the network came back).
  void retryFailed() {
    for (final player in _players.values) {
      if (player.value.hasError) unawaited(player._retry());
    }
  }

  /// Mutes / unmutes every player, including ones created later.
  void setMuted({required bool muted}) {
    _muted = muted;
    for (final player in _players.values) {
      unawaited(player._setVolume(muted ? 0 : 1));
    }
  }

  /// Disposes every player; the pool is unusable afterwards.
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    for (final player in _players.values) {
      unawaited(player._release());
    }
    _players.clear();
  }
}
