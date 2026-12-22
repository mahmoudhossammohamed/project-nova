import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/l10n/failure_messages.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/shared/video/upload_manager.dart';
import 'package:nova_app/shared/video/video_uploader.dart';

/// Localised one-line description of an upload [state].
String uploadStatusLabel(AppLocalizations l10n, UploadState state) {
  final percent = (state.overall * 100).round();
  return switch (state.stage) {
    UploadStage.idle => '',
    UploadStage.preparing => l10n.uploadPreparing,
    UploadStage.uploading => l10n.uploadUploading(percent),
    UploadStage.processing => l10n.uploadProcessing(percent),
    UploadStage.publishing => l10n.uploadPublishing,
    UploadStage.done =>
      state.result?.isPublished ?? false
          ? l10n.uploadDonePublished
          : l10n.uploadDoneDraft,
    UploadStage.failed => l10n.uploadFailed,
    UploadStage.cancelled => l10n.uploadCancelled,
  };
}

/// Compact, app-wide indicator of the background upload (Home, Create).
///
/// Renders nothing while idle. Offers cancel while running and retry / dismiss
/// afterwards, so an upload the user navigated away from is never lost.
class UploadProgressChip extends ConsumerWidget {
  /// Creates the chip.
  const UploadProgressChip({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(uploadManagerProvider);
    if (state.stage == UploadStage.idle) return const SizedBox.shrink();
    final l10n = context.l10n;
    final manager = ref.read(uploadManagerProvider.notifier);
    final scheme = context.colors;
    final failed = state.stage == UploadStage.failed;
    final label = uploadStatusLabel(l10n, state);
    final detail = failed && state.failure != null
        ? state.failure!.localizedMessage(l10n)
        : null;

    return Semantics(
      container: true,
      liveRegion: true,
      label: detail == null ? label : '$label. $detail',
      child: Material(
        color: scheme.surfaceContainerHighest,
        elevation: 3,
        borderRadius: BorderRadius.circular(NovaRadii.lg),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 320),
          child: Padding(
            padding: const EdgeInsetsDirectional.only(
              start: NovaSpacing.md,
              top: NovaSpacing.xs,
              bottom: NovaSpacing.xs,
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Flexible(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: context.text.labelLarge?.copyWith(
                          color: failed ? scheme.error : scheme.onSurface,
                        ),
                      ),
                      if (state.isActive)
                        Padding(
                          padding: const EdgeInsets.only(top: NovaSpacing.xs),
                          child: LinearProgressIndicator(
                            value:
                                state.stage == UploadStage.preparing ||
                                    state.stage == UploadStage.publishing
                                ? null
                                : state.overall,
                            minHeight: 3,
                          ),
                        ),
                    ],
                  ),
                ),
                if (state.isActive)
                  IconButton(
                    tooltip: l10n.uploadCancel,
                    onPressed: manager.cancel,
                    icon: const Icon(Icons.close_rounded),
                  )
                else ...[
                  if (failed)
                    IconButton(
                      tooltip: l10n.commonRetry,
                      onPressed: manager.retry,
                      icon: const Icon(Icons.refresh_rounded),
                    ),
                  IconButton(
                    tooltip: l10n.commonClose,
                    onPressed: manager.dismiss,
                    icon: const Icon(Icons.close_rounded),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
