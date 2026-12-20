import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/media/media_uploader.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/pagination/paged_notifier.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/features/runtime_config/domain/runtime_config.dart';
import 'package:nova_app/features/runtime_config/runtime_config_providers.dart';
import 'package:nova_app/features/video_create/data/video_picker.dart';
import 'package:nova_app/features/video_create/domain/create_form.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/video_repository.dart';

/// Editing state of the create flow.
class CreateFormNotifier extends AutoDisposeNotifier<CreateFormState> {
  @override
  CreateFormState build() => const CreateFormState();

  /// Server limits (defaults until `GET /config` answers).
  RuntimeLimits get limits =>
      ref.read(runtimeConfigProvider).valueOrNull?.limits ??
      const RuntimeLimits();

  /// Longest allowed clip.
  Duration get maxClip => Duration(seconds: limits.maxVideoSeconds);

  /// Starts a new form for [video]; [total] is known once the player opened it.
  void setVideo(PickedVideo video, Duration total) {
    final end = total > maxClip ? maxClip : total;
    state = CreateFormState(
      source: video.source,
      fileName: video.fileName,
      mimeType: video.mimeType,
      total: total,
      trimEnd: end,
      coverTime: Duration.zero,
    );
  }

  /// Back to the picker.
  void clear() => state = const CreateFormState();

  /// Updates the kept range; the cover follows into the range.
  void setTrim(Duration start, Duration end) {
    var cover = state.coverTime;
    if (cover != null) {
      cover = cover < start ? start : (cover > end ? end : cover);
    }
    state = state.copyWith(trimStart: start, trimEnd: end, coverTime: cover);
  }

  /// Chooses the cover frame (drops a custom image).
  void setCoverTime(Duration time) =>
      state = state.copyWith(coverTime: time, clearCoverImage: true);

  /// Uses [image] as cover.
  void setCoverImage(PickedImage image) =>
      state = state.copyWith(coverImage: image);

  /// Removes the custom cover image.
  void clearCoverImage() => state = state.copyWith(clearCoverImage: true);

  /// Replaces the metadata.
  void setDetails(VideoDetails details) =>
      state = state.copyWith(details: details);

  /// Problems with the whole form.
  Set<CreateIssue> issues() => state.validate(
    maxClip: maxClip,
    maxBytes: limits.maxVideoMb * 1024 * 1024,
  );
}

/// State of the create form (disposed when the flow closes; the upload itself
/// lives in `uploadManagerProvider`).
final createFormProvider =
    NotifierProvider.autoDispose<CreateFormNotifier, CreateFormState>(
      CreateFormNotifier.new,
    );

/// Categories for the picker.
final createCategoriesProvider = FutureProvider.autoDispose<List<CategoryView>>(
  (ref) => ref.watch(videoRepositoryProvider).categories(),
);

/// A draft (`GET /videos/:id`) being edited.
final draftVideoProvider = FutureProvider.autoDispose.family<VideoView, String>(
  (ref, id) => ref.watch(videoRepositoryProvider).video(id),
);

/// `GET /me/drafts` pager.
class DraftsNotifier extends AutoDisposeNotifier<PagedState<VideoView>>
    with PagedLoaderMixin<VideoView> {
  @override
  PagedState<VideoView> build() => initPaging(ref);

  @override
  Future<CursorPage<VideoView>> fetchPage(String? cursor) =>
      ref.read(videoRepositoryProvider).drafts(cursor: cursor);

  @override
  String idOf(VideoView item) => item.id;

  /// Deletes draft [id] (optimistic); restores the list on failure.
  Future<AppFailure?> delete(String id) async {
    final before = state;
    removeWhere((video) => video.id == id);
    try {
      await ref.read(videoRepositoryProvider).delete(id);
      return null;
    } on AppFailure catch (failure) {
      state = before;
      return failure;
    }
  }
}

/// Drafts list.
final draftsProvider =
    NotifierProvider.autoDispose<DraftsNotifier, PagedState<VideoView>>(
      DraftsNotifier.new,
    );
