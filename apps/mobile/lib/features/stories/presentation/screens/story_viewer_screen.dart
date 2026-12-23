import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/relative_time.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/stories/domain/story_timeline.dart';
import 'package:nova_app/features/stories/presentation/widgets/story_viewers_sheet.dart';
import 'package:nova_app/features/stories/stories_providers.dart';
import 'package:nova_app/shared/models/story_view.dart';
import 'package:nova_app/shared/widgets/report_sheet.dart';
import 'package:video_player/video_player.dart';

/// Full-screen viewer of one user's stories: progress segments, tap
/// next/previous, hold to pause, auto-advance, caption, own-story actions.
class StoryViewerScreen extends ConsumerStatefulWidget {
  /// Creates the viewer for the stories of [userId].
  const StoryViewerScreen({required this.userId, super.key});

  /// Owner of the stories.
  final String userId;

  @override
  ConsumerState<StoryViewerScreen> createState() => _StoryViewerState();
}

class _StoryViewerState extends ConsumerState<StoryViewerScreen> {
  static const _tick = Duration(milliseconds: 50);

  List<StoryView>? _stories;
  AppFailure? _failure;
  StoryTimeline? _timeline;
  Timer? _timer;
  VideoPlayerController? _video;

  /// Bumped on every tick, so that only the progress bars redraw.
  final _progress = ValueNotifier<int>(0);

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _timer?.cancel();
    _video?.dispose();
    _progress.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _failure = null);
    try {
      var stories = <StoryView>[];
      final feed = await ref.read(storiesFeedProvider.future);
      for (final g in feed) {
        if (g.user.id == widget.userId) stories = g.stories;
      }
      if (stories.isEmpty) {
        stories = await ref
            .read(storiesRepositoryProvider)
            .userStories(widget.userId);
      }
      if (!mounted) return;
      if (stories.isEmpty) {
        context.pop();
        return;
      }
      // Start at the first unseen story.
      final firstUnseen = stories.indexWhere((s) => !s.viewer.seen);
      setState(() {
        _stories = stories;
        _timeline = StoryTimeline(
          count: stories.length,
          index: firstUnseen < 0 ? 0 : firstUnseen,
        );
      });
      _startStory();
      _timer = Timer.periodic(_tick, (_) => _onTick());
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _failure = failure);
    }
  }

  StoryView get _current => _stories![_timeline!.index];

  void _startStory() {
    final story = _current;
    _timeline!.start();
    _video?.dispose();
    _video = null;
    if (story.mediaType == StoryMediaType.video) {
      final controller = VideoPlayerController.networkUrl(
        Uri.parse(story.mediaUrl),
      );
      _video = controller;
      controller
          .initialize()
          .then((_) {
            if (!mounted || _video != controller) return;
            _timeline!.setDuration(controller.value.duration);
            controller.play();
            setState(() {});
          })
          .catchError((Object _) {
            if (mounted && _video == controller) _advance();
          });
    }
    if (story.author.id != ref.read(currentUserProvider)?.id) {
      unawaited(
        ref
            .read(storiesFeedProvider.notifier)
            .markViewed(story.author.id, story.id),
      );
    }
    setState(() {});
  }

  void _onTick() {
    final timeline = _timeline;
    if (timeline == null || !mounted) return;
    final video = _video;
    // A video only advances while it is really playing (not buffering).
    if (video != null &&
        !(video.value.isInitialized && video.value.isPlaying) &&
        !timeline.isPaused) {
      return;
    }
    if (timeline.tick(_tick)) {
      _advance();
    } else {
      _progress.value++;
    }
  }

  void _advance() {
    if (_timeline!.next()) {
      _startStory();
    } else {
      context.pop();
    }
  }

  void _previous() {
    final before = _timeline!.index;
    _timeline!.previous();
    if (_timeline!.index != before) {
      _startStory();
    } else {
      _timeline!.start(length: _video?.value.duration);
      unawaited(_video?.seekTo(Duration.zero));
      setState(() {});
    }
  }

  void _hold(bool held) {
    final timeline = _timeline;
    if (timeline == null) return;
    if (held) {
      timeline.pause();
      unawaited(_video?.pause());
    } else {
      timeline.resume();
      unawaited(_video?.play());
    }
  }

  Future<void> _delete() async {
    final l10n = context.l10n;
    final story = _current;
    _hold(true);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: Text(l10n.storyDeleteTitle),
        content: Text(l10n.storyDeleteBody),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(d, false),
            child: Text(l10n.commonCancel),
          ),
          TextButton(
            onPressed: () => Navigator.pop(d, true),
            child: Text(l10n.storyDelete),
          ),
        ],
      ),
    );
    if (!mounted) return;
    if (confirmed != true) {
      _hold(false);
      return;
    }
    try {
      await ref.read(storiesRepositoryProvider).delete(story.id);
      ref
          .read(storiesFeedProvider.notifier)
          .removeStory(story.author.id, story.id);
      if (mounted) context.pop();
    } on AppFailure {
      if (mounted) {
        _hold(false);
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(l10n.storyDeleteFailed)));
      }
    }
  }

  Future<void> _report() async {
    final l10n = context.l10n;
    final story = _current;
    _hold(true);
    final sent = await showReportSheet(
      context,
      title: l10n.storyReport,
      onSubmit: (reason, details) async {
        try {
          await ref
              .read(storiesRepositoryProvider)
              .report(story.id, reason, details: details);
          return null;
        } on AppFailure catch (failure) {
          return failure;
        }
      },
    );
    if (mounted) {
      _hold(false);
      if (sent) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(l10n.storyReported)));
      }
    }
  }

  Future<void> _showViewers() async {
    _hold(true);
    await showStoryViewersSheet(context, _current);
    if (mounted) _hold(false);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final timeline = _timeline;
    final stories = _stories;
    if (_failure != null) {
      return Scaffold(
        appBar: AppBar(),
        body: ErrorState(failure: _failure!, onRetry: _load),
      );
    }
    if (timeline == null || stories == null) {
      return const Scaffold(
        backgroundColor: Colors.black,
        body: NovaStorySkeleton(),
      );
    }
    final story = stories[timeline.index];
    final mine = story.author.id == ref.watch(currentUserProvider)?.id;
    final rtl = Directionality.of(context) == TextDirection.rtl;
    return Scaffold(
      backgroundColor: Colors.black,
      body: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTapUp: (d) {
          final width = MediaQuery.sizeOf(context).width;
          final inStart = rtl
              ? d.localPosition.dx > width * 2 / 3
              : d.localPosition.dx < width / 3;
          inStart ? _previous() : _advance();
        },
        onLongPressStart: (_) => _hold(true),
        onLongPressEnd: (_) => _hold(false),
        onVerticalDragEnd: (d) {
          if ((d.primaryVelocity ?? 0) > 300) context.pop();
        },
        child: Stack(
          fit: StackFit.expand,
          children: [
            _media(story),
            SafeArea(
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.all(NovaSpacing.sm),
                    child: RepaintBoundary(
                      child: ListenableBuilder(
                        listenable: _progress,
                        builder: (context, _) => Row(
                          children: [
                            for (var i = 0; i < stories.length; i++)
                              Expanded(
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 2,
                                  ),
                                  child: LinearProgressIndicator(
                                    value: timeline.segmentProgress(i),
                                    minHeight: 3,
                                    color: Colors.white,
                                    backgroundColor: Colors.white30,
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                  Row(
                    children: [
                      const SizedBox(width: NovaSpacing.sm),
                      NovaAvatar(
                        name: story.author.displayName,
                        imageUrl: story.author.avatarUrl,
                        size: 36,
                      ),
                      const SizedBox(width: NovaSpacing.sm),
                      Expanded(
                        child: Text(
                          '${story.author.displayName} · '
                          '${formatRelativeTime(l10n, story.createdAt)}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(color: Colors.white),
                        ),
                      ),
                      PopupMenuButton<String>(
                        tooltip: l10n.storyMore,
                        iconColor: Colors.white,
                        onOpened: () => _hold(true),
                        onCanceled: () => _hold(false),
                        onSelected: (v) =>
                            v == 'delete' ? _delete() : _report(),
                        itemBuilder: (_) => [
                          if (mine)
                            PopupMenuItem(
                              value: 'delete',
                              child: Text(l10n.storyDelete),
                            )
                          else
                            PopupMenuItem(
                              value: 'report',
                              child: Text(l10n.storyReport),
                            ),
                        ],
                      ),
                      IconButton(
                        tooltip: MaterialLocalizations.of(context)
                            .closeButtonTooltip,
                        color: Colors.white,
                        icon: const Icon(Icons.close),
                        onPressed: () => context.pop(),
                      ),
                    ],
                  ),
                  const Spacer(),
                  if (story.caption != null && story.caption!.isNotEmpty)
                    Container(
                      width: double.infinity,
                      color: Colors.black54,
                      padding: const EdgeInsets.all(NovaSpacing.lg),
                      child: Text(
                        story.caption!,
                        style: const TextStyle(color: Colors.white),
                      ),
                    ),
                  if (mine)
                    TextButton.icon(
                      onPressed: _showViewers,
                      style: TextButton.styleFrom(
                        foregroundColor: Colors.white,
                        minimumSize: const Size(48, 48),
                      ),
                      icon: const Icon(Icons.visibility_outlined),
                      label: Text(l10n.storyViewers(story.viewsCount ?? 0)),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _media(StoryView story) {
    final video = _video;
    if (story.mediaType == StoryMediaType.video) {
      if (video == null || !video.value.isInitialized) {
        return const NovaMediaSkeleton();
      }
      return Center(
        child: AspectRatio(
          aspectRatio: video.value.aspectRatio,
          child: VideoPlayer(video),
        ),
      );
    }
    return NovaNetworkImage(url: story.mediaUrl, fit: BoxFit.contain);
  }
}
