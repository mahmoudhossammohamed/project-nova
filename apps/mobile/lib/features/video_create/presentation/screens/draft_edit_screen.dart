import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/video_create/domain/create_form.dart';
import 'package:nova_app/features/video_create/presentation/controllers/create_controller.dart';
import 'package:nova_app/features/video_create/presentation/widgets/video_details_form.dart';
import 'package:nova_app/shared/models/video_upload_models.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/upload_manager.dart';
import 'package:nova_app/shared/video/video_repository.dart';

/// Continue a server draft: edit its details, save, or publish.
class DraftEditScreen extends ConsumerWidget {
  /// Creates the screen for draft [videoId].
  const DraftEditScreen({required this.videoId, super.key});

  /// Draft to edit.
  final String videoId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final draft = ref.watch(draftVideoProvider(videoId));
    return Scaffold(
      appBar: AppBar(title: Text(l10n.draftEditTitle)),
      body: SafeArea(
        child: draft.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (error, _) => ErrorState(
            failure: error is AppFailure ? error : const UnknownFailure(),
            onRetry: () => ref.invalidate(draftVideoProvider(videoId)),
          ),
          data: (video) => _DraftEditor(video: video),
        ),
      ),
    );
  }
}

class _DraftEditor extends ConsumerStatefulWidget {
  const _DraftEditor({required this.video});

  final VideoView video;

  @override
  ConsumerState<_DraftEditor> createState() => _DraftEditorState();
}

class _DraftEditorState extends ConsumerState<_DraftEditor> {
  late VideoDetails _details = VideoDetails(
    caption: widget.video.caption,
    description: widget.video.description ?? '',
    hashtags: widget.video.hashtags,
    categoryId: widget.video.category?.id,
    visibility: widget.video.visibility,
    allowComments: widget.video.allowComments,
  );
  bool _saving = false;

  Future<void> _save({required bool publish}) async {
    final l10n = context.l10n;
    if (_details.validate().isNotEmpty) {
      NovaSnack.show(context, l10n.createFixErrors);
      return;
    }
    final repo = ref.read(videoRepositoryProvider);
    setState(() => _saving = true);
    try {
      var video = await repo.update(widget.video.id, _details.toPatch());
      if (publish) video = await repo.publish(video.id);
      ref.invalidate(draftsProvider);
      if (!mounted) return;
      NovaSnack.success(
        context,
        publish ? l10n.draftPublished : l10n.draftSaved,
      );
      context.canPop() ? context.pop() : context.go(AppRoutes.home);
    } on AppFailure catch (failure) {
      if (mounted) NovaSnack.failure(context, failure);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final video = widget.video;
    final status = ProcessingStatus.parse(video.processingStatus);
    final pending = ref.read(uploadManagerProvider.notifier).pending;
    final canResume =
        status == ProcessingStatus.pendingUpload &&
        pending?.videoId == video.id;
    final uploading = ref.watch(uploadManagerProvider).isActive;
    final categories = ref.watch(createCategoriesProvider);
    return ListView(
      padding: NovaSpacing.page,
      children: [
        if (status == ProcessingStatus.failed)
          Padding(
            padding: const EdgeInsets.only(bottom: NovaSpacing.md),
            child: NovaBanner(
              message: l10n.draftProcessingFailed,
              kind: NovaBannerKind.error,
            ),
          ),
        if (status == ProcessingStatus.pendingUpload)
          Padding(
            padding: const EdgeInsets.only(bottom: NovaSpacing.md),
            child: NovaBanner(
              message: canResume
                  ? l10n.draftResumeAvailable
                  : l10n.draftUploadMissing,
              kind: NovaBannerKind.warning,
              actionLabel: canResume && !uploading ? l10n.createResume : null,
              onAction: canResume && !uploading
                  ? () {
                      unawaited(
                        ref
                            .read(uploadManagerProvider.notifier)
                            .resumePending(),
                      );
                      context.canPop()
                          ? context.pop()
                          : context.go(AppRoutes.home);
                    }
                  : null,
            ),
          ),
        VideoDetailsForm(
          details: _details,
          onChanged: (value) => setState(() => _details = value),
          categories: categories,
          onRetryCategories: () => ref.invalidate(createCategoriesProvider),
        ),
        const SizedBox(height: NovaSpacing.lg),
        NovaButton(
          label: l10n.createPublish,
          isLoading: _saving,
          onPressed: _saving || status == ProcessingStatus.failed
              ? null
              : () => unawaited(_save(publish: true)),
        ),
        const SizedBox(height: NovaSpacing.sm),
        NovaButton(
          label: l10n.draftSaveChanges,
          variant: NovaButtonVariant.secondary,
          onPressed: _saving ? null : () => unawaited(_save(publish: false)),
        ),
      ],
    );
  }
}
