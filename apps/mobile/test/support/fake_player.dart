import 'package:flutter/widgets.dart';
import 'package:nova_app/shared/video/player_handle.dart';

/// Scriptable [PlayerHandle]; records what the pool asked of it.
class FakeHandle extends ValueNotifier<PlayerSnapshot> implements PlayerHandle {
  FakeHandle(this.source, {this.failInit = false}) : super(PlayerSnapshot.idle);

  final PlayerSource source;
  final bool failInit;
  bool initialised = false;
  bool disposed = false;
  bool playing = false;
  double volume = 1;
  bool looping = false;

  @override
  Future<void> initialize() async {
    await Future<void>.value();
    if (failInit) throw StateError('init failed');
    initialised = true;
    value = const PlayerSnapshot(
      isInitialized: true,
      duration: Duration(seconds: 10),
      aspectRatio: 0.56,
    );
  }

  @override
  Future<void> play() async => playing = true;

  @override
  Future<void> pause() async => playing = false;

  @override
  Future<void> seekTo(Duration position) async {}

  @override
  Future<void> setLooping({required bool looping}) async =>
      this.looping = looping;

  @override
  Future<void> setVolume(double volume) async => this.volume = volume;

  @override
  Widget buildSurface() => const SizedBox();

  @override
  Future<void> dispose() async {
    disposed = true;
    super.dispose();
  }
}
