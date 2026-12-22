import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/video_feed/playback/video_controller_pool.dart';
import 'package:nova_app/shared/models/video_upload_models.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/player_handle.dart';

/// Callbacks of a [FeedItem].
class FeedItemActions {
  /// Creates the callback set.
  const FeedItemActions({
    this.onTogglePlay,
    this.onToggleMute,
    this.onLike,
    this.onComment,
    this.onSave,
    this.onShare,
    this.onFollow,
    this.onCreator,
    this.onHashtag,
    this.onMore,
    this.onRetry,
    this.onSeekStart,
    this.onSeekEnd,
  });

  /// Tap on the video surface.
  final VoidCallback? onTogglePlay;

  /// Mute button.
  final VoidCallback? onToggleMute;

  /// Like button.
  final VoidCallback? onLike;

  /// Comment button.
  final VoidCallback? onComment;

  /// Save button.
  final VoidCallback? onSave;

  /// Share button.
  final VoidCallback? onShare;

  /// Follow button.
  final VoidCallback? onFollow;

  /// Creator avatar / name.
  final VoidCallback? onCreator;

  /// Hashtag in the caption (without `#`).
  final ValueChanged<String>? onHashtag;

  /// "More" (report) button.
  final VoidCallback? onMore;

  /// Retry after a playback failure.
  final VoidCallback? onRetry;

  /// Scrubbing started.
  final VoidCallback? onSeekStart;

  /// Scrubbing finished at the given position.
  final ValueChanged<Duration>? onSeekEnd;
}

/// One full-screen video page: picture, creator info, actions, progress.
class FeedItem extends StatelessWidget {
  /// Creates the page. [player] is `null` while the video is outside the
  /// pool window (the poster is shown instead).
  const FeedItem({
    required this.video,
    required this.player,
    required this.muted,
    required this.userPaused,
    required this.actions,
    super.key,
    this.topInset = 0,
  });

  /// Video to render.
  final VideoView video;

  /// Pooled player, when one exists.
  final PooledPlayer? player;

  /// Sound is muted.
  final bool muted;

  /// The viewer paused with a tap.
  final bool userPaused;

  /// Callbacks.
  final FeedItemActions actions;

  /// Space reserved at the top for the feed tabs.
  final double topInset;

  @override
  Widget build(BuildContext context) {
    final nova = context.nova;
    final l10n = context.l10n;
    final p = player;
    return ColoredBox(
      color: Colors.black,
      child: Stack(
        fit: StackFit.expand,
        children: [
          if (p == null)
            _Surface(video: video, snapshot: PlayerSnapshot.idle, player: null)
          else
            ListenableBuilder(
              listenable: p,
              builder: (context, _) =>
                  _Surface(video: video, snapshot: p.value, player: p),
            ),
          Positioned.fill(
            child: Semantics(
              button: true,
              label: userPaused ? l10n.feedPlay : l10n.feedPause,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: actions.onTogglePlay,
              ),
            ),
          ),
          const Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            height: 280,
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [Colors.transparent, Color(0x99000000)],
                  ),
                ),
              ),
            ),
          ),
          if (userPaused)
            Center(
              child: IgnorePointer(
                child: Icon(
                  Icons.play_arrow_rounded,
                  size: 72,
                  color: nova.onVideo.withValues(alpha: 0.85),
                ),
              ),
            ),
          if (p != null)
            ListenableBuilder(
              listenable: p,
              builder: (context, _) =>
                  _StatusLayer(snapshot: p.value, onRetry: actions.onRetry),
            ),
          PositionedDirectional(
            top: topInset,
            end: NovaSpacing.sm,
            child: _TopButtons(
              muted: muted,
              onToggleMute: actions.onToggleMute,
              onMore: actions.onMore,
            ),
          ),
          PositionedDirectional(
            start: NovaSpacing.lg,
            end: 88,
            bottom: NovaSpacing.xl,
            child: _Info(video: video, actions: actions),
          ),
          PositionedDirectional(
            end: NovaSpacing.xs,
            bottom: NovaSpacing.xl,
            child: VideoActionRail(
              likeCount: video.stats.likes,
              commentCount: video.stats.comments,
              saveCount: video.stats.saves,
              shareCount: video.stats.shares,
              isLiked: video.viewer.liked,
              isSaved: video.viewer.saved,
              onLike: actions.onLike,
              onComment: actions.onComment,
              onSave: actions.onSave,
              onShare: actions.onShare,
            ),
          ),
          if (p != null)
            Positioned(
              left: 0,
              right: 0,
              bottom: 0,
              child: ListenableBuilder(
                listenable: p,
                builder: (context, _) {
                  final s = p.value;
                  return VideoProgressBar(
                    position: s.position,
                    duration: s.duration,
                    buffered: s.buffered,
                    onSeekStart: actions.onSeekStart,
                    onSeekEnd: actions.onSeekEnd,
                    onSeekUpdate: (_) {},
                  );
                },
              ),
            ),
        ],
      ),
    );
  }
}

class _Surface extends StatelessWidget {
  const _Surface({
    required this.video,
    required this.snapshot,
    required this.player,
  });

  final VideoView video;
  final PlayerSnapshot snapshot;
  final PooledPlayer? player;

  @override
  Widget build(BuildContext context) {
    final aspect =
        snapshot.aspectRatio ?? video.playback.resolvedAspectRatio ?? 9 / 16;
    final thumb = video.playback.thumbnailUrl;
    return FullScreenVideoFrame(
      aspectRatio: aspect,
      video: snapshot.isInitialized && player != null
          ? player!.buildSurface()
          : thumb == null
          ? const SizedBox.shrink()
          : NovaNetworkImage(url: thumb),
    );
  }
}

class _StatusLayer extends StatelessWidget {
  const _StatusLayer({required this.snapshot, required this.onRetry});

  final PlayerSnapshot snapshot;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final nova = context.nova;
    if (snapshot.hasError) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              l10n.feedVideoError,
              style: context.text.bodyMedium?.copyWith(color: nova.onVideo),
            ),
            const SizedBox(height: NovaSpacing.sm),
            NovaButton(
              label: l10n.commonRetry,
              onPressed: onRetry,
              variant: NovaButtonVariant.secondary,
              size: NovaButtonSize.small,
              expand: false,
            ),
          ],
        ),
      );
    }
    final loading = !snapshot.isInitialized || snapshot.isBuffering;
    if (!loading) return const SizedBox.shrink();
    return Center(
      child: IgnorePointer(
        child: Semantics(
          label: l10n.feedLoadingVideo,
          child: SizedBox.square(
            dimension: 36,
            child: CircularProgressIndicator(
              strokeWidth: 3,
              color: nova.onVideo,
            ),
          ),
        ),
      ),
    );
  }
}

class _TopButtons extends StatelessWidget {
  const _TopButtons({
    required this.muted,
    required this.onToggleMute,
    required this.onMore,
  });

  final bool muted;
  final VoidCallback? onToggleMute;
  final VoidCallback? onMore;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final color = context.nova.onVideo;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton(
          tooltip: muted ? l10n.feedUnmute : l10n.feedMute,
          onPressed: onToggleMute,
          color: color,
          constraints: const BoxConstraints(
            minWidth: NovaSizes.minTapTarget,
            minHeight: NovaSizes.minTapTarget,
          ),
          icon: Icon(
            muted ? Icons.volume_off_rounded : Icons.volume_up_rounded,
          ),
        ),
        if (onMore != null)
          IconButton(
            tooltip: l10n.feedMoreOptions,
            onPressed: onMore,
            color: color,
            constraints: const BoxConstraints(
              minWidth: NovaSizes.minTapTarget,
              minHeight: NovaSizes.minTapTarget,
            ),
            icon: const Icon(Icons.more_horiz_rounded),
          ),
      ],
    );
  }
}

class _Info extends StatelessWidget {
  const _Info({required this.video, required this.actions});

  final VideoView video;
  final FeedItemActions actions;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final nova = context.nova;
    final author = video.author;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        VideoCreatorOverlay(
          username: author.username,
          displayName: author.displayName,
          avatarUrl: author.avatarUrl,
          isVerified: author.isVerified,
          isFollowing: video.viewer.isFollowingAuthor,
          showFollowButton: !video.viewer.isOwner,
          onFollowTap: actions.onFollow,
          onCreatorTap: actions.onCreator,
          caption: _captionWithTags(video),
          onHashtagTap: actions.onHashtag,
          sound: VideoSoundInfo(
            title: video.sound.title,
            artist: video.sound.artist,
            isOriginal: video.sound.isOriginal,
          ),
        ),
        Text(
          l10n.videoViewsCount(video.stats.views),
          style: context.text.labelMedium?.copyWith(
            color: nova.onVideo.withValues(alpha: 0.85),
          ),
        ),
      ],
    );
  }

  /// Hashtags the caption does not already contain are appended so they stay
  /// tappable.
  static String _captionWithTags(VideoView video) {
    final lower = video.caption.toLowerCase();
    final missing = video.hashtags
        .where((tag) => !lower.contains('#${tag.toLowerCase()}'))
        .map((tag) => '#$tag');
    return [video.caption, ...missing].where((s) => s.isNotEmpty).join(' ');
  }
}
