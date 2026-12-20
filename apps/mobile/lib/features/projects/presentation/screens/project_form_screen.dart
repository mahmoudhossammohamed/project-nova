import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/media/media_uploader.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/form_submission.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/profile/presentation/profile_providers.dart';
import 'package:nova_app/features/projects/data/projects_repository.dart';
import 'package:nova_app/features/projects/presentation/projects_providers.dart';
import 'package:nova_app/shared/forms/field_rules.dart';
import 'package:nova_app/shared/lists/paged_endpoints.dart';
import 'package:nova_app/shared/models/project_models.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';
import 'package:nova_app/shared/widgets/tags_field.dart';

/// An image chosen in the form: already uploaded (has [uploadId]) plus its
/// bytes for the preview.
class _FormImage {
  _FormImage(this.picked, this.uploadId);

  final PickedImage picked;
  final String uploadId;
}

/// Create or edit a project. Only the name is required; everything else is
/// optional. In edit mode, untouched fields are not sent.
class ProjectFormScreen extends ConsumerWidget {
  /// Creates the form; [projectId] switches it to edit mode.
  const ProjectFormScreen({super.key, this.projectId});

  /// Project to edit, or `null` to create.
  final String? projectId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final id = projectId;
    if (id == null) return const ProjectForm();
    final project = ref.watch(projectDetailProvider(id));
    return project.when(
      data: (p) => ProjectForm(initial: p),
      loading: () => Scaffold(
        appBar: AppBar(title: Text(l10n.projectEditTitle)),
        body: const NovaSkeletonList(itemCount: 4),
      ),
      error: (e, _) => Scaffold(
        appBar: AppBar(title: Text(l10n.projectEditTitle)),
        body: ErrorState(
          failure: asFailure(e),
          onRetry: () => ref.invalidate(projectDetailProvider(id)),
        ),
      ),
    );
  }
}

/// The project form itself.
class ProjectForm extends ConsumerStatefulWidget {
  /// Creates the form with optional [initial] values.
  const ProjectForm({super.key, this.initial});

  /// Project being edited.
  final ProjectView? initial;

  @override
  ConsumerState<ProjectForm> createState() => _ProjectFormState();
}

class _ProjectFormState extends ConsumerState<ProjectForm>
    with FormSubmission<ProjectForm> {
  static const _maxImages = 10;
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _name;
  late final TextEditingController _description;
  late final TextEditingController _url;
  late List<String> _skills;
  late String _visibility;
  late bool _featured;
  DateTime? _completedAt;
  final List<_FormImage> _newImages = [];
  bool _imagesTouched = false;
  bool _uploading = false;
  late List<VideoView> _videos;
  bool _videosTouched = false;

  bool get _editing => widget.initial != null;

  @override
  void initState() {
    super.initState();
    final p = widget.initial;
    _name = TextEditingController(text: p?.name);
    _description = TextEditingController(text: p?.description);
    _url = TextEditingController(text: p?.externalUrl);
    _skills = [...?p?.skills];
    _visibility = p?.visibility ?? 'PUBLIC';
    _featured = p?.isFeatured ?? false;
    _completedAt = p?.completedAt;
    _videos = [...?p?.videos];
  }

  @override
  void dispose() {
    _name.dispose();
    _description.dispose();
    _url.dispose();
    super.dispose();
  }

  Future<void> _addImages() async {
    final room = _maxImages - _newImages.length;
    if (room <= 0) return;
    final picked = await ref
        .read(imagePickerServiceProvider)
        .pickImages(limit: room);
    if (picked.isEmpty || !mounted) return;
    setState(() => _uploading = true);
    try {
      final uploader = ref.read(mediaUploaderProvider);
      for (final image in picked.take(room)) {
        final up = await uploader.uploadImage(image, purpose: 'PROJECT_IMAGE');
        _newImages.add(_FormImage(image, up.uploadId));
      }
      _imagesTouched = true;
    } on AppFailure catch (failure) {
      if (mounted) NovaSnack.failure(context, failure);
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Future<void> _pickDate() async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: _completedAt ?? now,
      firstDate: DateTime(1990),
      lastDate: DateTime(now.year + 1, 12, 31),
    );
    if (picked != null) setState(() => _completedAt = picked);
  }

  Future<void> _pickVideos() async {
    final me = ref.read(currentUserProvider);
    if (me == null) return;
    final chosen = await showNovaBottomSheet<List<VideoView>>(
      context: context,
      builder: (_) => _VideoPickerSheet(userId: me.id, selected: _videos),
    );
    if (chosen != null) {
      setState(() {
        _videos = chosen;
        _videosTouched = true;
      });
    }
  }

  Future<void> _save() async {
    FocusScope.of(context).unfocus();
    if (!_formKey.currentState!.validate() || _uploading) return;
    String? blankToNull(String s) => s.trim().isEmpty ? null : s.trim();
    final body = <String, Object?>{
      'name': _name.text.trim(),
      'description': blankToNull(_description.text),
      'skills': _skills,
      'externalUrl': blankToNull(_url.text),
      'completedAt': _completedAt?.toUtc().toIso8601String(),
      'visibility': _visibility,
      'isFeatured': _featured,
      if (!_editing || _imagesTouched)
        'imageUploadIds': [for (final i in _newImages) i.uploadId],
      if (!_editing || _videosTouched)
        'videoIds': [for (final v in _videos) v.id],
    };
    ProjectView? saved;
    final ok = await submit(() async {
      final repo = ref.read(projectsRepositoryProvider);
      saved = _editing
          ? await repo.update(widget.initial!.id, body)
          : await repo.create(body);
    });
    if (!ok || !mounted) return;
    final me = ref.read(currentUserProvider);
    if (me != null) {
      ref.invalidate(pagedProjectsProvider(ProfileEndpoints.projects(me.id)));
      ref.invalidate(portfolioProvider(me.id));
    }
    NovaSnack.success(
      context,
      _editing ? context.l10n.projectSaved : context.l10n.projectCreated,
    );
    if (_editing) {
      context.pop();
    } else {
      context.pushReplacement(AppRoutes.project(saved!.id));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final visibilityLabels = {
      'PUBLIC': l10n.visibilityPublic,
      'FOLLOWERS': l10n.visibilityFollowers,
      'PRIVATE': l10n.visibilityPrivate,
    };
    return Scaffold(
      appBar: AppBar(
        title: Text(_editing ? l10n.projectEditTitle : l10n.projectNewTitle),
      ),
      body: SafeArea(
        child: Form(
          key: _formKey,
          child: ListView(
            padding: NovaSpacing.page.add(
              const EdgeInsets.symmetric(vertical: NovaSpacing.lg),
            ),
            children: [
              MaxContentWidth(
                maxWidth: NovaSizes.maxFormWidth,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (hasGeneralFailure) ...[
                      NovaBanner.failure(context, failure!),
                      const SizedBox(height: NovaSpacing.lg),
                    ],
                    NovaTextField(
                      label: l10n.projectFieldName,
                      controller: _name,
                      maxLength: 120,
                      validator: (s) => FieldRules.requiredText(l10n, s),
                      errorText: serverError('name'),
                    ),
                    NovaTextField(
                      label: l10n.projectFieldDescription,
                      controller: _description,
                      maxLines: 5,
                      maxLength: 2000,
                      errorText: serverError('description'),
                    ),
                    NovaTextField(
                      label: l10n.projectFieldUrl,
                      controller: _url,
                      forceLtr: true,
                      keyboardType: TextInputType.url,
                      validator: (s) => FieldRules.httpsUrl(l10n, s),
                      errorText: serverError('externalUrl'),
                    ),
                    const SizedBox(height: NovaSpacing.md),
                    TagsField(
                      label: l10n.profileSkills,
                      values: _skills,
                      onChanged: (v) => setState(() => _skills = v),
                    ),
                    const SizedBox(height: NovaSpacing.lg),
                    ListTile(
                      minTileHeight: 56,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.event_outlined),
                      title: Text(l10n.projectFieldCompletedAt),
                      subtitle: Text(
                        _completedAt == null
                            ? l10n.projectNoDate
                            : MaterialLocalizations.of(
                                context,
                              ).formatMediumDate(_completedAt!),
                      ),
                      trailing: _completedAt == null
                          ? null
                          : IconButton(
                              tooltip: l10n.projectClearDate,
                              icon: const Icon(Icons.close_rounded),
                              onPressed: () =>
                                  setState(() => _completedAt = null),
                            ),
                      onTap: _pickDate,
                    ),
                    Text(
                      l10n.projectFieldVisibility,
                      style: context.text.labelLarge,
                    ),
                    const SizedBox(height: NovaSpacing.xs),
                    Wrap(
                      spacing: NovaSpacing.sm,
                      children: [
                        for (final e in visibilityLabels.entries)
                          NovaChip(
                            label: e.value,
                            selected: _visibility == e.key,
                            onSelected: (_) =>
                                setState(() => _visibility = e.key),
                          ),
                      ],
                    ),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(l10n.projectFieldFeatured),
                      value: _featured,
                      onChanged: (v) => setState(() => _featured = v),
                    ),
                    const SizedBox(height: NovaSpacing.md),
                    _ImagesSection(
                      existing: _editing && !_imagesTouched
                          ? widget.initial!.images
                          : const [],
                      images: _newImages,
                      uploading: _uploading,
                      onAdd: _addImages,
                      onRemove: (i) => setState(() {
                        _newImages.remove(i);
                        _imagesTouched = true;
                      }),
                    ),
                    const SizedBox(height: NovaSpacing.lg),
                    Text(
                      l10n.projectAttachedVideos,
                      style: context.text.titleSmall,
                    ),
                    Wrap(
                      spacing: NovaSpacing.sm,
                      children: [
                        for (final v in _videos)
                          InputChip(
                            label: Text(
                              v.caption.isEmpty ? v.id : v.caption,
                              overflow: TextOverflow.ellipsis,
                            ),
                            onDeleted: () => setState(() {
                              _videos.remove(v);
                              _videosTouched = true;
                            }),
                          ),
                      ],
                    ),
                    Align(
                      alignment: AlignmentDirectional.centerStart,
                      child: TextButton.icon(
                        icon: const Icon(Icons.video_library_outlined),
                        label: Text(l10n.projectAttachVideos),
                        onPressed: _pickVideos,
                      ),
                    ),
                    const SizedBox(height: NovaSpacing.xl),
                    NovaButton(
                      label: l10n.commonSave,
                      isLoading: isSubmitting,
                      onPressed: _uploading ? null : _save,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ImagesSection extends StatelessWidget {
  const _ImagesSection({
    required this.existing,
    required this.images,
    required this.uploading,
    required this.onAdd,
    required this.onRemove,
  });

  final List<ProjectImage> existing;
  final List<_FormImage> images;
  final bool uploading;
  final VoidCallback onAdd;
  final ValueChanged<_FormImage> onRemove;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(l10n.projectImages, style: context.text.titleSmall),
        const SizedBox(height: NovaSpacing.xs),
        Wrap(
          spacing: NovaSpacing.sm,
          runSpacing: NovaSpacing.sm,
          children: [
            for (final e in existing)
              ClipRRect(
                borderRadius: NovaRadii.mdAll,
                child: SizedBox.square(
                  dimension: 80,
                  child: NovaNetworkImage(url: e.url),
                ),
              ),
            for (final i in images)
              Stack(
                children: [
                  ClipRRect(
                    borderRadius: NovaRadii.mdAll,
                    child: Image.memory(
                      i.picked.bytes,
                      width: 80,
                      height: 80,
                      fit: BoxFit.cover,
                      semanticLabel: l10n.projectImageSemantics(
                        images.indexOf(i) + 1,
                        images.length,
                      ),
                    ),
                  ),
                  PositionedDirectional(
                    top: 0,
                    end: 0,
                    child: IconButton.filled(
                      iconSize: 16,
                      tooltip: l10n.projectRemoveImage,
                      icon: const Icon(Icons.close_rounded),
                      onPressed: () => onRemove(i),
                    ),
                  ),
                ],
              ),
            if (uploading)
              const SizedBox.square(
                dimension: 80,
                child: Center(child: CircularProgressIndicator()),
              ),
          ],
        ),
        TextButton.icon(
          icon: const Icon(Icons.add_photo_alternate_outlined),
          label: Text(
            existing.isEmpty
                ? l10n.projectAddImages
                : l10n.projectReplaceImages,
          ),
          onPressed: uploading ? null : onAdd,
        ),
      ],
    );
  }
}

class _VideoPickerSheet extends ConsumerStatefulWidget {
  const _VideoPickerSheet({required this.userId, required this.selected});

  final String userId;
  final List<VideoView> selected;

  @override
  ConsumerState<_VideoPickerSheet> createState() => _VideoPickerSheetState();
}

class _VideoPickerSheetState extends ConsumerState<_VideoPickerSheet> {
  late final List<VideoView> _chosen = [...widget.selected];

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final endpoint = ProfileEndpoints.videos(widget.userId);
    final state = ref.watch(pagedVideosProvider(endpoint));
    final notifier = ref.read(pagedVideosProvider(endpoint).notifier);
    return SizedBox(
      height: MediaQuery.sizeOf(context).height * 0.7,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(NovaSpacing.lg),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    l10n.projectAttachVideos,
                    style: context.text.titleMedium,
                  ),
                ),
                TextButton(
                  onPressed: () => Navigator.of(context).pop(_chosen),
                  child: Text(l10n.commonDone),
                ),
              ],
            ),
          ),
          Expanded(
            child: state.isEmpty
                ? EmptyState(
                    icon: Icons.video_library_outlined,
                    title: l10n.profileNoVideosTitle,
                  )
                : ListView.builder(
                    itemCount: state.items.length + (state.canLoadMore ? 1 : 0),
                    itemBuilder: (context, i) {
                      if (i >= state.items.length) {
                        notifier.loadMore();
                        return const Padding(
                          padding: EdgeInsets.all(NovaSpacing.lg),
                          child: Center(child: CircularProgressIndicator()),
                        );
                      }
                      final v = state.items[i];
                      final on = _chosen.any((c) => c.id == v.id);
                      return CheckboxListTile(
                        value: on,
                        title: Text(
                          v.caption.isEmpty ? v.id : v.caption,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                        onChanged: (_) => setState(() {
                          if (on) {
                            _chosen.removeWhere((c) => c.id == v.id);
                          } else {
                            _chosen.add(v);
                          }
                        }),
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }
}
