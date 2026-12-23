import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/video_create/presentation/controllers/create_controller.dart';
import 'package:nova_app/shared/models/video_upload_models.dart';
import 'package:nova_app/shared/models/video_view.dart';

/// Server drafts of the viewer (`GET /me/drafts`): continue, delete.
class DraftsScreen extends ConsumerWidget {
  /// Creates the screen.
  const DraftsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final state = ref.watch(draftsProvider);
    final notifier = ref.read(draftsProvider.notifier);
    return Scaffold(
      appBar: AppBar(title: Text(l10n.draftsTitle)),
      body: SafeArea(
        child: PagedListView<VideoView>(
          state: state,
          onRefresh: notifier.refresh,
          onLoadMore: notifier.loadMore,
          onRetry: notifier.retry,
          skeleton: const NovaMediaRowsSkeleton(),
          empty: EmptyState(
            icon: Icons.drafts_outlined,
            title: l10n.draftsEmptyTitle,
            message: l10n.draftsEmptyBody,
            actionLabel: l10n.emptyCreateVideo,
            onAction: () => unawaited(context.push<void>(AppRoutes.create)),
          ),
          itemBuilder: (context, video, index) => _DraftTile(
            video: video,
            onOpen: () =>
                unawaited(context.push<void>(AppRoutes.createDraft(video.id))),
            onDelete: () async {
              final confirmed = await showNovaConfirmDialog(
                context: context,
                title: l10n.draftDeleteTitle,
                message: l10n.draftDeleteMessage,
                confirmLabel: l10n.draftDelete,
                destructive: true,
              );
              if (!confirmed) return;
              final failure = await notifier.delete(video.id);
              if (failure != null && context.mounted) {
                NovaSnack.failure(context, failure);
              }
            },
          ),
        ),
      ),
    );
  }
}

class _DraftTile extends StatelessWidget {
  const _DraftTile({
    required this.video,
    required this.onOpen,
    required this.onDelete,
  });

  final VideoView video;
  final VoidCallback onOpen;
  final VoidCallback onDelete;

  String _status(AppLocalizations l10n) =>
      switch (ProcessingStatus.parse(video.processingStatus)) {
        ProcessingStatus.ready => l10n.draftStatusReady,
        ProcessingStatus.failed ||
        ProcessingStatus.rejected => l10n.draftStatusFailed,
        ProcessingStatus.pendingUpload => l10n.draftStatusPendingUpload,
        _ => l10n.draftStatusProcessing,
      };

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final thumb = video.playback.thumbnailUrl;
    final title = video.caption.trim().isEmpty
        ? l10n.draftUntitled
        : video.caption.trim();
    return Semantics(
      container: true,
      label: '$title. ${_status(l10n)}',
      child: ListTile(
        minTileHeight: 72,
        onTap: onOpen,
        leading: ClipRRect(
          borderRadius: BorderRadius.circular(NovaRadii.xs),
          child: SizedBox(
            width: 48,
            height: 64,
            child: thumb == null
                ? ColoredBox(
                    color: context.colors.surfaceContainerHighest,
                    child: const Icon(Icons.movie_outlined),
                  )
                : NovaNetworkImage(url: thumb),
          ),
        ),
        title: Text(title, maxLines: 2, overflow: TextOverflow.ellipsis),
        subtitle: Text(_status(l10n)),
        trailing: IconButton(
          tooltip: l10n.draftDeleteTitle,
          onPressed: onDelete,
          icon: const Icon(Icons.delete_outline_rounded),
        ),
      ),
    );
  }
}
