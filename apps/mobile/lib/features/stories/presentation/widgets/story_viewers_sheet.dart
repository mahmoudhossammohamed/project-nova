import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/relative_time.dart';
import 'package:nova_app/features/stories/stories_providers.dart';
import 'package:nova_app/shared/models/story_view.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';

final _viewersProvider = FutureProvider.autoDispose
    .family<List<StoryViewerEntry>, String>(
      (ref, id) async =>
          (await ref.watch(storiesRepositoryProvider).viewers(id)).items,
    );

/// Bottom sheet listing who viewed an own story.
Future<void> showStoryViewersSheet(BuildContext context, StoryView story) =>
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      sheetAnimationStyle: NovaMotion.sheet,
      builder: (_) => _ViewersSheet(storyId: story.id),
    );

class _ViewersSheet extends ConsumerWidget {
  const _ViewersSheet({required this.storyId});

  final String storyId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final viewers = ref.watch(_viewersProvider(storyId));
    return SizedBox(
      height: MediaQuery.sizeOf(context).height * 0.6,
      child: AsyncValueView<List<StoryViewerEntry>>(
        value: viewers,
        skeleton: const NovaSkeletonList(itemCount: 4),
        onRetry: () => ref.invalidate(_viewersProvider(storyId)),
        errorBuilder: (failure) => ErrorState(
          failure: failure,
          title: l10n.storyViewersFailed,
          onRetry: () => ref.invalidate(_viewersProvider(storyId)),
        ),
        data: (list) => list.isEmpty
            ? EmptyState(
                icon: Icons.visibility_outlined,
                title: l10n.storyNoViewers,
                actionLabel: l10n.feedRefresh,
                onAction: () => ref.invalidate(_viewersProvider(storyId)),
              )
            : ListView(
                children: [
                  for (final v in list)
                    ListTile(
                      minTileHeight: 56,
                      leading: NovaAvatar(
                        name: v.user.displayName,
                        imageUrl: v.user.avatarUrl,
                      ),
                      title: Text(v.user.displayName),
                      subtitle: Text(formatRelativeTime(l10n, v.viewedAt)),
                    ),
                ],
              ),
      ),
    );
  }
}
