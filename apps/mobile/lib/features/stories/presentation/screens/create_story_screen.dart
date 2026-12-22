import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/media/file_upload_service.dart';
import 'package:nova_app/core/media/local_media_picker.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/stories/stories_providers.dart';
import 'package:nova_app/shared/models/story_view.dart';

/// Create a story: pick (gallery/camera) → caption + visibility → upload via
/// signed URL (`STORY_MEDIA`) → `POST /stories`.
class CreateStoryScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const CreateStoryScreen({super.key});

  @override
  ConsumerState<CreateStoryScreen> createState() => _CreateStoryState();
}

class _CreateStoryState extends ConsumerState<CreateStoryScreen> {
  final _caption = TextEditingController();
  PickedLocalMedia? _media;
  StoryVisibility _visibility = StoryVisibility.followers;
  double? _progress;
  AppFailure? _failure;

  bool get _busy => _progress != null;

  @override
  void dispose() {
    _caption.dispose();
    super.dispose();
  }

  Future<void> _pick(bool video, LocalMediaSource source) async {
    final picker = ref.read(localMediaPickerProvider);
    final picked = video
        ? await picker.pickVideo(source)
        : await picker.pickImage(source);
    if (picked != null && mounted) setState(() => _media = picked);
  }

  Future<void> _post() async {
    final media = _media;
    if (media == null || _busy) return;
    setState(() {
      _progress = 0;
      _failure = null;
    });
    try {
      final uploadId = await ref
          .read(fileUploadServiceProvider)
          .upload(
            path: media.path,
            mimeType: media.mimeType,
            purpose: UploadPurposes.storyMedia,
            fileName: media.fileName,
            onProgress: (p) {
              if (mounted) setState(() => _progress = p);
            },
          );
      await ref
          .read(storiesRepositoryProvider)
          .create(
            uploadId: uploadId,
            mediaType: media.isVideo
                ? StoryMediaType.video
                : StoryMediaType.image,
            visibility: _visibility,
            caption: _caption.text,
          );
      ref.invalidate(storiesFeedProvider);
      if (mounted) context.pop();
    } on AppFailure catch (failure) {
      if (mounted) {
        setState(() {
          _progress = null;
          _failure = failure;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final media = _media;
    return Scaffold(
      appBar: AppBar(title: Text(l10n.storyCreateTitle)),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(NovaSpacing.lg),
          children: [
            AspectRatio(
              aspectRatio: 9 / 16,
              child: ClipRRect(
                borderRadius: NovaRadii.mdAll,
                child: ColoredBox(
                  color: context.colors.surfaceContainerHighest,
                  child: media == null
                      ? Center(child: Text(l10n.storyPickPrompt))
                      : media.isVideo
                      ? Center(
                          child: Icon(
                            Icons.videocam,
                            size: 64,
                            semanticLabel: l10n.chatPreviewVideo,
                          ),
                        )
                      : Image.file(File(media.path), fit: BoxFit.cover),
                ),
              ),
            ),
            const SizedBox(height: NovaSpacing.md),
            Wrap(
              spacing: NovaSpacing.sm,
              children: [
                OutlinedButton.icon(
                  onPressed: _busy
                      ? null
                      : () => _pick(false, LocalMediaSource.gallery),
                  icon: const Icon(Icons.photo_library_outlined),
                  label: Text(l10n.chatAttachPhoto),
                ),
                OutlinedButton.icon(
                  onPressed: _busy
                      ? null
                      : () => _pick(true, LocalMediaSource.gallery),
                  icon: const Icon(Icons.video_library_outlined),
                  label: Text(l10n.chatAttachVideo),
                ),
                OutlinedButton.icon(
                  onPressed: _busy
                      ? null
                      : () => _pick(false, LocalMediaSource.camera),
                  icon: const Icon(Icons.photo_camera_outlined),
                  label: Text(l10n.chatAttachCamera),
                ),
              ],
            ),
            const SizedBox(height: NovaSpacing.lg),
            TextField(
              controller: _caption,
              maxLength: 200,
              enabled: !_busy,
              decoration: InputDecoration(labelText: l10n.storyCaptionLabel),
            ),
            Text(l10n.storyVisibilityLabel, style: context.text.titleSmall),
            RadioGroup<StoryVisibility>(
              groupValue: _visibility,
              onChanged: (v) {
                if (v != null && !_busy) setState(() => _visibility = v);
              },
              child: Column(
                children: [
                  for (final v in StoryVisibility.values)
                    RadioListTile<StoryVisibility>(
                      value: v,
                      title: Text(switch (v) {
                        StoryVisibility.public => l10n.storyVisibilityPublic,
                        StoryVisibility.followers =>
                          l10n.storyVisibilityFollowers,
                        StoryVisibility.private => l10n.storyVisibilityPrivate,
                      }),
                    ),
                ],
              ),
            ),
            if (_busy) LinearProgressIndicator(value: _progress),
            if (_failure != null)
              Padding(
                padding: const EdgeInsets.only(top: NovaSpacing.sm),
                child: Text(
                  l10n.storyPostFailed,
                  style: TextStyle(color: context.colors.error),
                ),
              ),
            const SizedBox(height: NovaSpacing.md),
            FilledButton(
              onPressed: media == null || _busy ? null : _post,
              child: Text(l10n.storyPost),
            ),
          ],
        ),
      ),
    );
  }
}
