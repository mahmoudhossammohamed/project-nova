import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/share/share_service.dart';
import 'package:nova_app/shared/video/player_handle.dart';
import 'package:nova_app/shared/video/player_providers.dart';
import 'package:nova_app/shared/video/video_repository.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';

final _singleVideoProvider = FutureProvider.autoDispose
    .family<VideoView, String>(
      (ref, id) => ref.watch(videoRepositoryProvider).video(id),
    );

/// Full-screen page for one video (`/v/:id`, grid taps). A deliberately
/// simple viewer: the feed pager is a separate component owned by the feed.
class SingleVideoScreen extends ConsumerWidget {
  /// Creates the page.
  const SingleVideoScreen({required this.videoId, super.key});

  /// Video id.
  final String videoId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final video = ref.watch(_singleVideoProvider(videoId));
    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.videoTitle),
        actions: [
          IconButton(
            tooltip: l10n.profileShare,
            icon: const Icon(Icons.ios_share_rounded),
            onPressed: () =>
                ref.read(shareServiceProvider).share(ShareKind.video, videoId),
          ),
        ],
      ),
      body: SafeArea(
        child: AsyncValueView<VideoView>(
          value: video,
          onRetry: () => ref.invalidate(_singleVideoProvider(videoId)),
          data: (v) => _Viewer(video: v),
        ),
      ),
    );
  }
}

class _Viewer extends ConsumerStatefulWidget {
  const _Viewer({required this.video});

  final VideoView video;

  @override
  ConsumerState<_Viewer> createState() => _ViewerState();
}

class _ViewerState extends ConsumerState<_Viewer> {
  PlayerHandle? _player;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    final p = widget.video.playback;
    final hls = p.hlsUrl;
    final url = hls ?? p.mp4Url;
    if (url == null) {
      _failed = true;
      return;
    }
    final player = ref.read(playerHandleFactoryProvider)(
      PlayerSource.network(url, isHls: hls != null),
    );
    _player = player;
    player
        .initialize()
        .then((_) async {
          if (!mounted) return;
          await player.setLooping(looping: true);
          await player.play();
          if (mounted) setState(() {});
        })
        .catchError((Object _) {
          if (mounted) setState(() => _failed = true);
        });
  }

  @override
  void dispose() {
    _player?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final v = widget.video;
    final player = _player;
    return Column(
      children: [
        Expanded(
          child: ColoredBox(
            color: Colors.black,
            child: Center(
              child: _failed || player == null
                  ? Text(
                      l10n.videoUnavailable,
                      style: const TextStyle(color: Colors.white),
                    )
                  : ValueListenableBuilder<PlayerSnapshot>(
                      valueListenable: player,
                      builder: (context, snap, _) => !snap.isInitialized
                          ? const CircularProgressIndicator()
                          : GestureDetector(
                              onTap: () => snap.isPlaying
                                  ? player.pause()
                                  : player.play(),
                              child: Semantics(
                                label: snap.isPlaying
                                    ? l10n.videoPause
                                    : l10n.videoPlay,
                                button: true,
                                child: player.buildSurface(),
                              ),
                            ),
                    ),
            ),
          ),
        ),
        ListTile(
          leading: NovaAvatar(
            name: v.author.displayName,
            imageUrl: v.author.avatarUrl,
          ),
          title: Text(v.author.displayName),
          subtitle: v.caption.isEmpty
              ? Text('@${v.author.username}')
              : Text(v.caption, maxLines: 2, overflow: TextOverflow.ellipsis),
          onTap: () => context.push(AppRoutes.user(v.author.username)),
        ),
        const SizedBox(height: NovaSpacing.xs),
        Text(
          l10n.videoViewsCount(v.stats.views),
          style: context.text.bodySmall,
        ),
        const SizedBox(height: NovaSpacing.sm),
      ],
    );
  }
}
