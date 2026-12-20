import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/shared/video/player_handle.dart';
import 'package:nova_app/shared/video/video_player_handle.dart';

/// Builds players. Production uses the `video_player` plugin; widget tests
/// override it with fakes (the plugin needs a platform channel).
final playerHandleFactoryProvider = Provider<PlayerHandleFactory>(
  (ref) => VideoPlayerHandle.new,
);
