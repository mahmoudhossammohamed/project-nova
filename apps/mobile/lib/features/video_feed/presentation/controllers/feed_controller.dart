import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/pagination/paged_notifier.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/video_repository.dart';

/// One Home feed (`for-you`, `following` or `latest`): cursor pagination plus
/// the optimistic interactions of the video overlay.
///
/// Every toggle updates the UI first, calls the API and, on failure, restores
/// the previous values and returns the [AppFailure] so the screen can show it.
/// A second tap on the same toggle while its request is in flight is ignored
/// (no out-of-order responses, no double counting).
class FeedNotifier extends FamilyNotifier<PagedState<VideoView>, FeedKind>
    with PagedLoaderMixin<VideoView> {
  final Set<String> _pending = {};

  @override
  PagedState<VideoView> build(FeedKind arg) => initPaging(ref);

  VideoRepository get _repo => ref.read(videoRepositoryProvider);

  @override
  Future<CursorPage<VideoView>> fetchPage(String? cursor) =>
      _repo.feed(arg, cursor: cursor);

  @override
  String idOf(VideoView item) => item.id;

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
      updateItem(
        id,
        (v) => v.copyWith(
          viewer: v.viewer.copyWith(liked: result.liked),
          stats: v.stats.copyWith(likes: result.likesCount),
        ),
      );
      return null;
    } on AppFailure catch (failure) {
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
      updateItem(
        id,
        (v) => v.copyWith(
          viewer: v.viewer.copyWith(saved: result.saved),
          stats: v.stats.copyWith(saves: result.savesCount),
        ),
      );
      return null;
    } on AppFailure catch (failure) {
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
      apply(following: wasFollowing);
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
}

/// The three feeds, kept alive so switching tabs keeps position and items.
final feedProvider =
    NotifierProvider.family<FeedNotifier, PagedState<VideoView>, FeedKind>(
      FeedNotifier.new,
    );

/// Page index of each feed (restored when the user comes back to a tab).
final feedPositionProvider = StateProvider.family<int, FeedKind>(
  (ref, kind) => 0,
);

/// The selected Home tab.
final selectedFeedProvider = StateProvider<FeedKind>((ref) => FeedKind.forYou);
