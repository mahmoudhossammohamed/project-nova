import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/media/media_uploader.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/video_create/data/video_picker.dart';
import 'package:nova_app/features/video_create/domain/create_form.dart';
import 'package:nova_app/features/video_create/presentation/controllers/create_controller.dart';
import 'package:nova_app/features/video_create/presentation/widgets/cover_picker.dart';
import 'package:nova_app/features/video_create/presentation/widgets/trim_editor.dart';
import 'package:nova_app/features/video_create/presentation/widgets/video_details_form.dart';
import 'package:nova_app/shared/video/player_handle.dart';
import 'package:nova_app/shared/video/player_providers.dart';
import 'package:nova_app/shared/video/upload_manager.dart';
import 'package:nova_app/shared/video/video_uploader.dart';
import 'package:nova_app/shared/widgets/upload_progress_chip.dart';

enum _Step { pick, edit, details }

/// Full-screen **Create** flow, opened by the bottom bar's centre action as a
/// modal route above the tabs: pick or record → trim + cover → details →
/// publish / save as draft. The upload itself runs in `uploadManagerProvider`
/// so closing the screen never cancels it.
class CreateScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const CreateScreen({super.key});

  @override
  ConsumerState<CreateScreen> createState() => _CreateScreenState();
}

class _CreateScreenState extends ConsumerState<CreateScreen> {
  _Step _step = _Step.pick;
  PlayerHandle? _player;
  bool _busy = false;
  String? _error;
  bool _permissionDenied = false;

  @override
  void dispose() {
    final player = _player;
    if (player != null) unawaited(player.dispose());
    super.dispose();
  }

  Future<void> _pick(VideoPickSource source) async {
    final l10n = context.l10n;
    setState(() {
      _busy = true;
      _error = null;
      _permissionDenied = false;
    });
    final notifier = ref.read(createFormProvider.notifier);
    try {
      final picked = await ref
          .read(videoPickerProvider)
          .pick(
            source,
            maxDuration: source == VideoPickSource.camera
                ? notifier.maxClip
                : null,
          );
      if (picked == null || !mounted) return;
      final handle = ref.read(playerHandleFactoryProvider)(
        PlayerSource.file(picked.source.path),
      );
      try {
        await handle.initialize();
        await handle.setLooping(looping: true);
      } on Object {
        await handle.dispose();
        if (mounted) setState(() => _error = l10n.createVideoUnreadable);
        return;
      }
      if (!mounted) {
        await handle.dispose();
        return;
      }
      final total = handle.value.duration;
      if (total <= Duration.zero) {
        await handle.dispose();
        setState(() => _error = l10n.createVideoUnreadable);
        return;
      }
      final old = _player;
      _player = handle;
      if (old != null) unawaited(old.dispose());
      notifier.setVideo(picked, total);
      unawaited(handle.play());
      setState(() => _step = _Step.edit);
    } on PickerPermissionDenied {
      if (mounted) setState(() => _permissionDenied = true);
    } on Object {
      if (mounted) setState(() => _error = l10n.createPickFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pickCoverImage() async {
    final l10n = context.l10n;
    final limits = ref.read(createFormProvider.notifier).limits;
    try {
      final image = await ref.read(imagePickerServiceProvider).pickImage();
      if (image == null || !mounted) return;
      if (image.sizeBytes > limits.maxImageMb * 1024 * 1024) {
        NovaSnack.show(context, l10n.coverTooLarge(limits.maxImageMb));
        return;
      }
      ref.read(createFormProvider.notifier).setCoverImage(image);
    } on Object {
      if (mounted) NovaSnack.show(context, l10n.createPickFailed);
    }
  }

  void _back() {
    switch (_step) {
      case _Step.details:
        setState(() => _step = _Step.edit);
      case _Step.edit:
        unawaited(_confirmDiscard());
      case _Step.pick:
        _close();
    }
  }

  Future<void> _confirmDiscard() async {
    final l10n = context.l10n;
    final discard = await showNovaConfirmDialog(
      context: context,
      title: l10n.createDiscardTitle,
      message: l10n.createDiscardMessage,
      confirmLabel: l10n.createDiscard,
      destructive: true,
    );
    if (!discard || !mounted) return;
    final player = _player;
    _player = null;
    if (player != null) unawaited(player.dispose());
    ref.read(createFormProvider.notifier).clear();
    setState(() => _step = _Step.pick);
  }

  void _close() =>
      context.canPop() ? context.pop() : context.go(AppRoutes.home);

  Future<void> _submit({required bool publish}) async {
    final l10n = context.l10n;
    final notifier = ref.read(createFormProvider.notifier);
    final issues = notifier.issues();
    if (issues.isNotEmpty ||
        ref.read(createFormProvider).details.validate().isNotEmpty) {
      NovaSnack.show(context, l10n.createFixErrors);
      return;
    }
    unawaited(_player?.pause());
    final job = ref.read(createFormProvider).toJob(publish: publish);
    unawaited(ref.read(uploadManagerProvider.notifier).start(job));
    NovaSnack.show(
      context,
      publish ? l10n.createUploadStartedPublish : l10n.createUploadStartedDraft,
    );
    _close();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    // Progress ticks redraw the upload chip, not this screen.
    final (:idle, :active) = ref.watch(
      uploadManagerProvider.select(
        (u) => (idle: u.stage == UploadStage.idle, active: u.isActive),
      ),
    );
    final form = ref.watch(createFormProvider);
    return PopScope(
      canPop: _step == _Step.pick,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _back();
      },
      child: Scaffold(
        appBar: AppBar(
          leading: IconButton(
            tooltip: _step == _Step.details
                ? l10n.commonBack
                : l10n.commonClose,
            icon: Icon(
              _step == _Step.details
                  ? Icons.arrow_back_rounded
                  : Icons.close_rounded,
            ),
            onPressed: _back,
          ),
          title: Text(l10n.createTitle),
          actions: [
            if (_step == _Step.pick)
              IconButton(
                tooltip: l10n.draftsTitle,
                icon: const Icon(Icons.drafts_outlined),
                onPressed: () =>
                    unawaited(context.push<void>(AppRoutes.createDrafts)),
              ),
          ],
        ),
        body: SafeArea(
          child: Column(
            children: [
              if (!idle)
                const Padding(
                  padding: EdgeInsets.all(NovaSpacing.sm),
                  child: UploadProgressChip(),
                ),
              Expanded(
                child: switch (_step) {
                  _Step.pick => _PickStep(
                    busy: _busy || active,
                    uploading: active,
                    error: _error,
                    permissionDenied: _permissionDenied,
                    onPick: _pick,
                  ),
                  _Step.edit => _EditStep(
                    player: _player!,
                    form: form,
                    onCoverImage: _pickCoverImage,
                    onNext: () => setState(() {
                      unawaited(_player?.pause());
                      _step = _Step.details;
                    }),
                  ),
                  _Step.details => _DetailsStep(onSubmit: _submit),
                },
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _PickStep extends ConsumerWidget {
  const _PickStep({
    required this.busy,
    required this.uploading,
    required this.error,
    required this.permissionDenied,
    required this.onPick,
  });

  final bool busy;
  final bool uploading;
  final String? error;
  final bool permissionDenied;
  final Future<void> Function(VideoPickSource source) onPick;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final limits = ref.read(createFormProvider.notifier).limits;
    final manager = ref.read(uploadManagerProvider.notifier);
    final pending = uploading ? null : manager.pending;
    return ListView(
      padding: NovaSpacing.page,
      children: [
        const SizedBox(height: NovaSpacing.lg),
        Icon(
          Icons.video_call_rounded,
          size: 72,
          color: context.colors.primary,
          semanticLabel: l10n.createTitle,
        ),
        const SizedBox(height: NovaSpacing.md),
        Text(
          l10n.createPickTitle,
          textAlign: TextAlign.center,
          style: context.text.headlineSmall,
        ),
        const SizedBox(height: NovaSpacing.xs),
        Text(
          l10n.createPickBody(limits.maxVideoSeconds, limits.maxVideoMb),
          textAlign: TextAlign.center,
          style: context.text.bodyMedium?.copyWith(
            color: context.colors.onSurfaceVariant,
          ),
        ),
        const SizedBox(height: NovaSpacing.xl),
        if (error != null) ...[
          NovaBanner(message: error!, kind: NovaBannerKind.error),
          const SizedBox(height: NovaSpacing.md),
        ],
        if (permissionDenied) ...[
          NovaBanner(
            message: l10n.createPermissionDenied,
            kind: NovaBannerKind.warning,
          ),
          const SizedBox(height: NovaSpacing.md),
        ],
        if (uploading) ...[
          NovaBanner(message: l10n.createUploadBusy),
          const SizedBox(height: NovaSpacing.md),
        ],
        if (pending != null) ...[
          _ResumeCard(pending: pending),
          const SizedBox(height: NovaSpacing.md),
        ],
        NovaButton(
          label: l10n.createRecord,
          icon: Icons.videocam_rounded,
          isLoading: busy && !uploading,
          onPressed: busy
              ? null
              : () => unawaited(onPick(VideoPickSource.camera)),
        ),
        const SizedBox(height: NovaSpacing.md),
        NovaButton(
          label: l10n.createChooseFromGallery,
          icon: Icons.photo_library_outlined,
          variant: NovaButtonVariant.secondary,
          onPressed: busy
              ? null
              : () => unawaited(onPick(VideoPickSource.gallery)),
        ),
        const SizedBox(height: NovaSpacing.md),
        Text(
          l10n.createPermissionsNote,
          textAlign: TextAlign.center,
          style: context.text.bodySmall?.copyWith(
            color: context.colors.onSurfaceVariant,
          ),
        ),
      ],
    );
  }
}

class _ResumeCard extends ConsumerStatefulWidget {
  const _ResumeCard({required this.pending});

  final PendingUpload pending;

  @override
  ConsumerState<_ResumeCard> createState() => _ResumeCardState();
}

class _ResumeCardState extends ConsumerState<_ResumeCard> {
  bool _discarded = false;

  @override
  Widget build(BuildContext context) {
    if (_discarded) return const SizedBox.shrink();
    final l10n = context.l10n;
    final manager = ref.read(uploadManagerProvider.notifier);
    final pending = widget.pending;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(NovaSpacing.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(l10n.createResumeTitle, style: context.text.titleSmall),
            const SizedBox(height: NovaSpacing.xs),
            Text(
              pending.caption?.isNotEmpty ?? false
                  ? pending.caption!
                  : pending.fileName,
            ),
            const SizedBox(height: NovaSpacing.sm),
            Row(
              children: [
                Expanded(
                  child: NovaButton(
                    label: l10n.createResume,
                    size: NovaButtonSize.small,
                    onPressed: () => unawaited(manager.resumePending()),
                  ),
                ),
                const SizedBox(width: NovaSpacing.sm),
                Expanded(
                  child: NovaButton(
                    label: l10n.createDiscard,
                    size: NovaButtonSize.small,
                    variant: NovaButtonVariant.secondary,
                    onPressed: () {
                      setState(() => _discarded = true);
                      unawaited(manager.discardPending());
                    },
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _EditStep extends ConsumerWidget {
  const _EditStep({
    required this.player,
    required this.form,
    required this.onCoverImage,
    required this.onNext,
  });

  final PlayerHandle player;
  final CreateFormState form;
  final VoidCallback onCoverImage;
  final VoidCallback onNext;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final notifier = ref.read(createFormProvider.notifier);
    final issues = notifier.issues();
    final maxMb = notifier.limits.maxVideoMb;
    return ListView(
      padding: NovaSpacing.page,
      children: [
        ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(context).height * 0.4,
          ),
          child: ValueListenableBuilder<PlayerSnapshot>(
            valueListenable: player,
            builder: (context, snap, _) => Semantics(
              label: l10n.createPreviewSemantics,
              child: AspectRatio(
                aspectRatio: (snap.aspectRatio ?? 9 / 16).clamp(0.4, 2.0),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(NovaRadii.md),
                  child: ColoredBox(
                    color: Colors.black,
                    child: player.buildSurface(),
                  ),
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: NovaSpacing.lg),
        TrimEditor(
          player: player,
          total: form.total,
          start: form.trimStart,
          end: form.trimEnd,
          maxClip: notifier.maxClip,
          onChanged: notifier.setTrim,
        ),
        const SizedBox(height: NovaSpacing.lg),
        CoverPicker(
          player: player,
          rangeStart: form.trimStart,
          rangeEnd: form.trimEnd,
          coverTime: form.coverTime ?? form.trimStart,
          coverImage: form.coverImage,
          onCoverTime: notifier.setCoverTime,
          onPickImage: onCoverImage,
          onRemoveImage: notifier.clearCoverImage,
        ),
        const SizedBox(height: NovaSpacing.lg),
        if (issues.contains(CreateIssue.fileTooLarge))
          Padding(
            padding: const EdgeInsets.only(bottom: NovaSpacing.md),
            child: NovaBanner(
              message: l10n.createFileTooLarge(maxMb),
              kind: NovaBannerKind.error,
            ),
          ),
        NovaButton(
          label: l10n.commonNext,
          onPressed: issues.isEmpty ? onNext : null,
        ),
      ],
    );
  }
}

class _DetailsStep extends ConsumerWidget {
  const _DetailsStep({required this.onSubmit});

  final Future<void> Function({required bool publish}) onSubmit;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final form = ref.watch(createFormProvider);
    final notifier = ref.read(createFormProvider.notifier);
    final categories = ref.watch(createCategoriesProvider);
    final valid = form.details.validate().isEmpty;
    return ListView(
      padding: NovaSpacing.page,
      children: [
        VideoDetailsForm(
          details: form.details,
          onChanged: notifier.setDetails,
          categories: categories,
          onRetryCategories: () => ref.invalidate(createCategoriesProvider),
        ),
        const SizedBox(height: NovaSpacing.lg),
        NovaButton(
          label: l10n.createPublish,
          onPressed: valid ? () => unawaited(onSubmit(publish: true)) : null,
        ),
        const SizedBox(height: NovaSpacing.sm),
        NovaButton(
          label: l10n.createSaveDraft,
          variant: NovaButtonVariant.secondary,
          onPressed: valid ? () => unawaited(onSubmit(publish: false)) : null,
        ),
      ],
    );
  }
}
