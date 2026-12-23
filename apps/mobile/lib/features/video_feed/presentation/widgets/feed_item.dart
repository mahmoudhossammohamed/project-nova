import 'dart:async';

import 'package:flutter/services.dart';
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
///
/// A tap pauses or plays; a double tap likes and pops a heart where it landed.
class FeedItem extends StatefulWidget {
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
  State<FeedItem> createState() => _FeedItemState();
}

class _FeedItemState extends State<FeedItem> {
  /// Where the last double tap landed.
  Offset _tapAt = Offset.zero;

  /// Hearts on screen.
  final List<({int id, Offset at})> _bursts = [];
  int _nextBurst = 0;

  /// Likes (never unlikes) and pops a heart.
  void _onDoubleTap() {
    if (!widget.video.viewer.liked) widget.actions.onLike?.call();
    HapticFeedback.lightImpact();
    setState(() => _bursts.add((id: _nextBurst++, at: _tapAt)));
  }

  @override
  Widget build(BuildContext context) {
    final nova = context.nova;
    final l10n = context.l10n;
    final video = widget.video;
    final actions = widget.actions;
    final userPaused = widget.userPaused;
    final p = widget.player;
    final heroList = VideoHeroScope.listOf(context);
    Widget surface = _Surface(video: video, player: p);
    if (heroList != null) {
      surface = VideoCoverHero(
        list: heroList,
        videoId: video.id,
        thumbnailUrl: video.playback.thumbnailUrl,
        aspectRatio: video.playback.resolvedAspectRatio ?? 9 / 16,
        child: surface,
      );
    }
    return ColoredBox(
      color: Colors.black,
      child: Stack(
        fit: StackFit.expand,
        children: [
          surface,
          Positioned.fill(
            child: Semantics(
              button: true,
              label: userPaused ? l10n.feedPlay : l10n.feedPause,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: actions.onTogglePlay,
                // Only when liking is possible: a double-tap recogniser makes
                // single taps wait out the double-tap window.
                onDoubleTapDown: actions.onLike == null
                    ? null
                    : (details) => _tapAt = details.localPosition,
                onDoubleTap: actions.onLike == null ? null : _onDoubleTap,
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
          if (p != null) _StatusLayer(player: p, onRetry: actions.onRetry),
          PositionedDirectional(
            top: widget.topInset,
            end: NovaSpacing.sm,
            child: _TopButtons(
              muted: widget.muted,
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
              // Ticks several times a second; repaint only the bar.
              child: RepaintBoundary(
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
            ),
          for (final burst in _bursts)
            Positioned(
              key: ValueKey('burst-${burst.id}'),
              left: burst.at.dx - LikeBurst.size / 2,
              top: burst.at.dy - LikeBurst.size / 2,
              child: IgnorePointer(
                child: LikeBurst(
                  onDone: () => setState(() => _bursts.remove(burst)),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// What the picture needs from a player: whether the video can be built,
/// whether its first frame is painted, and its aspect ratio.
typedef _Frame = ({bool ready, bool painted, double? aspect});

/// Poster underneath, video on top. The poster stays until the player has
/// painted its first frame, then the video crossfades in over it, so there is
/// never a black flash, and the poster never resizes.
class _Surface extends StatefulWidget {
  const _Surface({required this.video, required this.player});

  final VideoView video;
  final PooledPlayer? player;

  @override
  State<_Surface> createState() => _SurfaceState();
}

class _SurfaceState extends State<_Surface> {
  late _Frame _frame = _read(painted: false);

  /// The crossfade is over, so the hidden poster can go.
  bool _revealed = false;

  @override
  void initState() {
    super.initState();
    widget.player?.addListener(_onPlayer);
  }

  @override
  void didUpdateWidget(_Surface oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (identical(oldWidget.player, widget.player)) return;
    oldWidget.player?.removeListener(_onPlayer);
    widget.player?.addListener(_onPlayer);
    _frame = _read(painted: false);
    _revealed = false;
  }

  @override
  void dispose() {
    widget.player?.removeListener(_onPlayer);
    super.dispose();
  }

  /// A frame is painted once playback moves past the start; it stays painted
  /// (loops, seeks) until the player is reset or fails.
  _Frame _read({required bool painted}) {
    final value = widget.player?.value ?? PlayerSnapshot.idle;
    final ready = value.isInitialized && !value.hasError;
    return (
      ready: ready,
      painted: ready && (painted || value.position > Duration.zero),
      aspect: value.aspectRatio,
    );
  }

  /// Rebuilds only when the picture changes, not on every position tick.
  void _onPlayer() {
    final next = _read(painted: _frame.painted);
    if (next == _frame) return;
    setState(() {
      _frame = next;
      if (!next.painted) _revealed = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final player = widget.player;
    final playback = widget.video.playback;
    final posterAspect = playback.resolvedAspectRatio ?? 9 / 16;
    final thumb = playback.thumbnailUrl;
    // See NovaNetworkImage: a zero-length animation must not use onEnd.
    final instant = MediaQuery.disableAnimationsOf(context);
    return Stack(
      fit: StackFit.expand,
      children: [
        if (_revealed || (instant && _frame.painted) || thumb == null)
          const SizedBox.shrink()
        else
          FullScreenVideoFrame(
            aspectRatio: posterAspect,
            // Loading or missing: the black frame is calmer than a skeleton.
            video: NovaNetworkImage(
              url: thumb,
              placeholder: (_) => const SizedBox.shrink(),
              fallback: (_) => const SizedBox.shrink(),
            ),
          ),
        if (player != null && _frame.ready)
          TweenAnimationBuilder<double>(
            key: const ValueKey('feed-video'),
            tween: Tween(begin: 0, end: _frame.painted ? 1 : 0),
            duration: instant ? Duration.zero : NovaMotion.normal,
            curve: NovaMotion.standard,
            onEnd: instant
                ? null
                : () => setState(() => _revealed = _frame.painted),
            builder: (context, opacity, child) =>
                Opacity(opacity: opacity, child: child),
            child: FullScreenVideoFrame(
              aspectRatio: _frame.aspect ?? posterAspect,
              video: player.buildSurface(),
            ),
          ),
      ],
    );
  }
}

/// Playback errors, and a spinner once buffering lasts long enough to notice.
class _StatusLayer extends StatefulWidget {
  const _StatusLayer({required this.player, required this.onRetry});

  final PooledPlayer player;
  final VoidCallback? onRetry;

  @override
  State<_StatusLayer> createState() => _StatusLayerState();
}

class _StatusLayerState extends State<_StatusLayer> {
  /// Short stalls and quick swipes never flash a spinner.
  static const _spinnerDelay = Duration(milliseconds: 400);

  Timer? _delay;
  bool _spinner = false;
  late bool _error = widget.player.value.hasError;

  @override
  void initState() {
    super.initState();
    widget.player.addListener(_onPlayer);
    _onPlayer();
  }

  @override
  void didUpdateWidget(_StatusLayer oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (identical(oldWidget.player, widget.player)) return;
    oldWidget.player.removeListener(_onPlayer);
    widget.player.addListener(_onPlayer);
    _delay?.cancel();
    _delay = null;
    _spinner = false;
    _error = widget.player.value.hasError;
    _onPlayer();
  }

  @override
  void dispose() {
    _delay?.cancel();
    widget.player.removeListener(_onPlayer);
    super.dispose();
  }

  void _onPlayer() {
    final value = widget.player.value;
    final loading =
        !value.hasError && (!value.isInitialized || value.isBuffering);
    if (loading) {
      _delay ??= Timer(_spinnerDelay, () => setState(() => _spinner = true));
    } else {
      _delay?.cancel();
      _delay = null;
    }
    if (value.hasError != _error || (_spinner && !loading)) {
      setState(() {
        _error = value.hasError;
        _spinner = _spinner && loading;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final nova = context.nova;
    if (_error) {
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
              onPressed: widget.onRetry,
              variant: NovaButtonVariant.secondary,
              size: NovaButtonSize.small,
              expand: false,
            ),
          ],
        ),
      );
    }
    if (!_spinner) return const SizedBox.shrink();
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
