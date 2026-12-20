import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/runtime_config/runtime_config_providers.dart';
import 'package:nova_app/features/stories/data/stories_repository.dart';
import 'package:nova_app/shared/models/story_view.dart';

/// Stories REST repository.
final storiesRepositoryProvider = Provider<StoriesRepository>(
  (ref) => StoriesRepository(ref.watch(apiClientProvider)),
);

/// Whether stories are enabled (remote feature flag). Everything in
/// `features/stories` is hidden when this is false.
final storiesEnabledProvider = Provider<bool>(
  (ref) => ref.watch(featureFlagsProvider).stories,
);

/// The stories feed (me + followed users); empty while the flag is off or
/// signed out. Own stories are listed first.
class StoriesFeedNotifier extends AsyncNotifier<List<StoryGroup>> {
  @override
  Future<List<StoryGroup>> build() async {
    final enabled = ref.watch(storiesEnabledProvider);
    final me = ref.watch(currentUserProvider.select((u) => u?.id));
    if (!enabled || me == null) return const [];
    final groups = await ref.watch(storiesRepositoryProvider).feed();
    final own = groups.where((g) => g.user.id == me);
    final rest = groups.where((g) => g.user.id != me);
    return [...own, ...rest];
  }

  /// Reloads the feed.
  Future<void> reload() async {
    ref.invalidateSelf();
    await future;
  }

  /// Marks [storyId] viewed locally and on the server (best effort).
  Future<void> markViewed(String userId, String storyId) async {
    final current = state.valueOrNull;
    if (current == null) return;
    state = AsyncData([
      for (final g in current)
        if (g.user.id != userId)
          g
        else
          () {
            final stories = [
              for (final s in g.stories)
                if (s.id == storyId)
                  s.copyWith(viewer: const StoryViewerState(seen: true))
                else
                  s,
            ];
            return g.copyWith(
              stories: stories,
              hasUnseen: stories.any((s) => !s.viewer.seen),
            );
          }(),
    ]);
    try {
      await ref.read(storiesRepositoryProvider).markViewed(storyId);
    } on AppFailure {
      // Idempotent; the next view retries.
    }
  }

  /// Removes a deleted story locally.
  void removeStory(String userId, String storyId) {
    final current = state.valueOrNull;
    if (current == null) return;
    state = AsyncData([
      for (final g in current)
        if (g.user.id != userId)
          g
        else if (g.stories.any((s) => s.id != storyId))
          g.copyWith(
            stories: [
              for (final s in g.stories)
                if (s.id != storyId) s,
            ],
          ),
    ]);
  }
}

/// The stories feed.
final storiesFeedProvider =
    AsyncNotifierProvider<StoriesFeedNotifier, List<StoryGroup>>(
      StoriesFeedNotifier.new,
    );
