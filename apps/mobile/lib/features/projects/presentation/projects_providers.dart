import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/features/projects/data/projects_repository.dart';
import 'package:nova_app/shared/models/project_models.dart';

/// One project with an optimistic like toggle.
class ProjectDetailNotifier extends AsyncNotifier<ProjectView> {
  ProjectDetailNotifier(this.arg);
  final String arg;

  @override
  Future<ProjectView> build() =>
      ref.watch(projectsRepositoryProvider).project(arg);

  /// Toggles the like; reverts and rethrows [AppFailure] on error.
  Future<void> toggleLike() async {
    final before = state.value;
    if (before == null) return;
    final liked = !before.viewer.liked;
    state = AsyncData(
      before.copyWith(
        viewer: before.viewer.copyWith(liked: liked),
        likesCount: (before.likesCount + (liked ? 1 : -1)).clamp(0, 1 << 31),
      ),
    );
    try {
      final result = await ref
          .read(projectsRepositoryProvider)
          .setLiked(arg, liked: liked);
      if (!ref.mounted) return;
      final current = state.value ?? before;
      state = AsyncData(
        current.copyWith(
          viewer: current.viewer.copyWith(liked: result.liked),
          likesCount: result.likesCount,
        ),
      );
    } on AppFailure {
      if (ref.mounted) state = AsyncData(before);
      rethrow;
    }
  }
}

/// Project by id.
final projectDetailProvider = AsyncNotifierProvider.autoDispose
    .family<ProjectDetailNotifier, ProjectView, String>(
      ProjectDetailNotifier.new,
    );

/// Own portfolio links with optimistic delete.
class PortfolioLinksNotifier extends AsyncNotifier<List<PortfolioLink>> {
  @override
  Future<List<PortfolioLink>> build() =>
      ref.watch(projectsRepositoryProvider).links();

  /// Adds a link (or updates [existing]).
  Future<void> save({
    required String title,
    required String url,
    PortfolioLink? existing,
    String? kind,
  }) async {
    final repo = ref.read(projectsRepositoryProvider);
    final body = {'title': title, 'url': url, 'kind': ?kind};
    final saved = existing == null
        ? await repo.addLink(body)
        : await repo.updateLink(existing.id, body);
    if (!ref.mounted) return;
    final list = [...state.value ?? const <PortfolioLink>[]];
    final index = list.indexWhere((l) => l.id == saved.id);
    if (index >= 0) {
      list[index] = saved;
    } else {
      list.add(saved);
    }
    state = AsyncData(list);
  }

  /// Deletes [link]; restores the list on failure.
  Future<void> remove(PortfolioLink link) async {
    final before = state.value ?? const <PortfolioLink>[];
    state = AsyncData([
      for (final l in before)
        if (l.id != link.id) l,
    ]);
    try {
      await ref.read(projectsRepositoryProvider).deleteLink(link.id);
    } on AppFailure {
      if (ref.mounted) state = AsyncData(before);
      rethrow;
    }
  }
}

/// Own portfolio links.
final portfolioLinksProvider =
    AsyncNotifierProvider.autoDispose<
      PortfolioLinksNotifier,
      List<PortfolioLink>
    >(PortfolioLinksNotifier.new);
