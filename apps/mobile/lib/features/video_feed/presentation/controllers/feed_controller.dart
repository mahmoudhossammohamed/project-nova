import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/legacy.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/media/image_disk_cache.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/pagination/paged_notifier.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/core/storage/account_snapshot.dart';
import 'package:nova_app/core/utils/app_logger.dart';
import 'package:nova_app/shared/lists/paged_endpoints.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/feed_source.dart';
import 'package:nova_app/shared/video/video_repository.dart';

/// One list of the full-screen viewer – a Home feed (`for-you`, `following`,
/// `latest`), the videos of a grid or a single video: cursor pagination plus
/// the optimistic interactions of the video overlay.
///
/// Every toggle updates the UI first, calls the API and, on failure, restores
/// the previous values and returns the [AppFailure] so the screen can show it.
/// A second tap on the same toggle while its request is in flight is ignored
/// (no out-of-order responses, no double counting).
class FeedNotifier extends Notifier<PagedState<VideoView>>
    with PagedLoaderMixin<VideoView> {
  FeedNotifier(this.arg);
  final FeedSource arg;

  /// How long a saved first page may still be shown.
  static const savedPageLifetime = Duration(hours: 24);

  final Set<String> _pending = {};

  @override
  PagedState<VideoView> build() {
    if (arg is FeedKind) ref.keepAlive();
    if (arg case VideoListSource(:final endpoint)) {
      final seed = ref.read(pagedVideosProvider(endpoint));
      if (seed.items.isNotEmpty) {
        initPaging(ref, autoLoad: false);
        return PagedState<VideoView>(
          items: seed.items,
          nextCursor: seed.nextCursor,
          hasLoaded: true,
          hasReachedEnd: seed.hasReachedEnd,
        );
      }
    }
    // Instant feed: show the saved page at once, then refresh behind it.
    final saved = arg == FeedKind.forYou ? _savedPage() : const <VideoView>[];
    if (saved.isNotEmpty) {
      initPaging(ref, autoLoad: false);
      unawaited(
        Future<void>.microtask(() {
          if (ref.mounted) return revalidate(_keepWatched);
        }),
      );
      return PagedState<VideoView>(items: saved, hasLoaded: true);
    }
    return initPaging(ref);
  }

  VideoRepository get _repo => ref.read(videoRepositoryProvider);

  @override
  Future<CursorPage<VideoView>> fetchPage(String? cursor) async =>
      switch (arg) {
        FeedKind.forYou when cursor == null => _fetchAndSaveFirstPage(),
        final FeedKind kind => _repo.feed(kind, cursor: cursor),
        VideoListSource(:final endpoint) => fetchVideoPage(
          ref.read(apiClientProvider),
          endpoint,
          cursor,
        ),
        SingleVideoSource(:final videoId) =>
          cursor == null
              ? CursorPage(items: [await _repo.video(videoId)])
              : const CursorPage<VideoView>(items: []),
        _ => throw StateError('Unknown feed source $arg'),
      };

  @override
  String idOf(VideoView item) => item.id;

  List<VideoView> _savedPage() {
    final items = ref
        .read(accountSnapshotProvider)
        .read(AccountSnapshot.feed, maxAge: savedPageLifetime)?['items'];
    if (items is! List) return const [];
    try {
      return [
        for (final item in items)
          VideoView.fromJson(item as Map<String, dynamic>),
      ];
    } on Object {
      return const []; // saved by an incompatible app version
    }
  }

  Future<CursorPage<VideoView>> _fetchAndSaveFirstPage() async {
    final snapshot = ref.read(accountSnapshotProvider);
    // Read before the request: the page belongs to whoever asked for it.
    final account = snapshot.owner;
    final page = await _repo.feed(FeedKind.forYou);
    if (account != null) {
      unawaited(
        snapshot.write(account, AccountSnapshot.feed, {
          'items': [for (final v in page.items) _withoutSignedLinks(v)],
        }),
      );
    }
    return page;
  }

  static VideoView _withoutSignedLinks(VideoView video) {
    final playback = video.playback;
    final category = video.category;
    return video.copyWith(
      playback: playback.copyWith(
        hlsUrl: savableMediaUrl(playback.hlsUrl),
        mp4Url: savableMediaUrl(playback.mp4Url),
        thumbnailUrl: savableMediaUrl(playback.thumbnailUrl),
      ),
      author: video.author.copyWith(
        avatarUrl: savableMediaUrl(video.author.avatarUrl),
      ),
      category: category?.copyWith(iconUrl: savableMediaUrl(category.iconUrl)),
    );
  }

  /// Everything up to the video being watched stays where it is (with fresh
  /// data when the new page has it); the new page follows.
  List<VideoView> _keepWatched(List<VideoView> shown, List<VideoView> fresh) {
    if (shown.isEmpty) return fresh;
    final watching = ref
        .read(feedPositionProvider(arg))
        .clamp(0, shown.length - 1);
    final newer = {for (final video in fresh) video.id: video};
    return [
      for (final video in shown.take(watching + 1)) newer[video.id] ?? video,
      ...fresh,
    ];
  }

  /// Fetches [id] again for fresh playback links (saved or expired ones).
  /// `false` when that failed; the item on screen is kept then.
  Future<bool> refreshVideo(String id) async {
    try {
      final video = await _repo.video(id);
      if (!ref.mounted) return false;
      updateItem(id, (_) => video);
      return true;
    } on AppFailure catch (failure) {
      AppLogger.debug('video refresh failed: ${failure.code}');
      return false;
    }
  }

  VideoView? _find(String id) {
    for (final video in state.items) {
      if (video.id == id) return video;
    }
    return null;
  }

  /// Likes / unlikes video [id]. Returns the failure, if any.
  Future<AppFailure?> toggleLike(String id) async {
    final video = _find(id);
    if (video == null || !_pending.add('like:$id')) return null;
    final wasLiked = video.viewer.liked;
    final before = video.stats.likes;
    updateItem(
      id,
      (v) => v.copyWith(
        viewer: v.viewer.copyWith(liked: !wasLiked),
        stats: v.stats.copyWith(
          likes: (before + (wasLiked ? -1 : 1)).clamp(0, 1 << 31),
        ),
      ),
    );
    try {
      final result = await _repo.setLiked(id, like: !wasLiked);
      if (!ref.mounted) return null;
      updateItem(
        id,
        (v) => v.copyWith(
          viewer: v.viewer.copyWith(liked: result.liked),
          stats: v.stats.copyWith(likes: result.likesCount),
        ),
      );
      return null;
    } on AppFailure catch (failure) {
      if (!ref.mounted) return failure;
      updateItem(
        id,
        (v) => v.copyWith(
          viewer: v.viewer.copyWith(liked: wasLiked),
          stats: v.stats.copyWith(likes: before),
        ),
      );
      return failure;
    } finally {
      _pending.remove('like:$id');
    }
  }

  /// Saves / unsaves video [id]. Returns the failure, if any.
  Future<AppFailure?> toggleSave(String id) async {
    final video = _find(id);
    if (video == null || !_pending.add('save:$id')) return null;
    final wasSaved = video.viewer.saved;
    final before = video.stats.saves;
    updateItem(
      id,
      (v) => v.copyWith(
        viewer: v.viewer.copyWith(saved: !wasSaved),
        stats: v.stats.copyWith(
          saves: (before + (wasSaved ? -1 : 1)).clamp(0, 1 << 31),
        ),
      ),
    );
    try {
      final result = await _repo.setSaved(id, save: !wasSaved);
      if (!ref.mounted) return null;
      updateItem(
        id,
        (v) => v.copyWith(
          viewer: v.viewer.copyWith(saved: result.saved),
          stats: v.stats.copyWith(saves: result.savesCount),
        ),
      );
      return null;
    } on AppFailure catch (failure) {
      if (!ref.mounted) return failure;
      updateItem(
        id,
        (v) => v.copyWith(
          viewer: v.viewer.copyWith(saved: wasSaved),
          stats: v.stats.copyWith(saves: before),
        ),
      );
      return failure;
    } finally {
      _pending.remove('save:$id');
    }
  }

  /// Follows / unfollows the author of video [id]; every loaded video of
  /// that creator flips together. Returns the failure, if any.
  Future<AppFailure?> toggleFollow(String id) async {
    final video = _find(id);
    if (video == null) return null;
    final authorId = video.author.id;
    if (!_pending.add('follow:$authorId')) return null;
    final wasFollowing = video.viewer.isFollowingAuthor;
    void apply({required bool following}) {
      state = state.copyWith(
        items: [
          for (final v in state.items)
            if (v.author.id == authorId)
              v.copyWith(
                viewer: v.viewer.copyWith(isFollowingAuthor: following),
              )
            else
              v,
        ],
      );
    }

    apply(following: !wasFollowing);
    try {
      await _repo.setFollowing(authorId, follow: !wasFollowing);
      return null;
    } on AppFailure catch (failure) {
      if (ref.mounted) apply(following: wasFollowing);
      return failure;
    } finally {
      _pending.remove('follow:$authorId');
    }
  }

  /// Adjusts the comment counter after the user added/removed a comment.
  void adjustCommentCount(String id, int delta) => updateItem(
    id,
    (v) => v.copyWith(
      stats: v.stats.copyWith(
        comments: (v.stats.comments + delta).clamp(0, 1 << 31),
      ),
    ),
  );

  /// Applies the counter returned by `POST /videos/:id/share`.
  void setShares(String id, int shares) => updateItem(
    id,
    (v) => v.copyWith(stats: v.stats.copyWith(shares: shares)),
  );

  /// "Not interested": removes video [id] from this list right away and
  /// tells the API, which hides it from the ranked feed and demotes its
  /// creator. On failure the video is put back where it was.
  Future<AppFailure?> notInterested(String id) async {
    final index = state.items.indexWhere((v) => v.id == id);
    if (index < 0 || !_pending.add('hide:$id')) return null;
    final video = state.items[index];
    removeWhere((v) => v.id == id);
    // The saved page must not bring it back on the next launch.
    unawaited(ref.read(accountSnapshotProvider).remove(AccountSnapshot.feed));
    try {
      await _repo.setNotInterested(id, notInterested: true);
      return null;
    } on AppFailure catch (failure) {
      if (!ref.mounted) return failure;
      if (_find(id) == null) {
        final items = [...state.items];
        items.insert(index.clamp(0, items.length), video);
        state = state.copyWith(items: items);
      }
      return failure;
    } finally {
      _pending.remove('hide:$id');
    }
  }
}

/// The three Home feeds are kept alive so switching tabs keeps position and
/// items; viewers of grids and single videos are disposed with their screen.
final feedProvider = NotifierProvider.autoDispose
    .family<FeedNotifier, PagedState<VideoView>, FeedSource>(FeedNotifier.new);

/// Page index of each feed (restored when the user comes back to a tab).
final feedPositionProvider = StateProvider.family<int, FeedSource>(
  (ref, source) => 0,
);

/// The selected Home tab.
final selectedFeedProvider = StateProvider<FeedKind>((ref) => FeedKind.forYou);
