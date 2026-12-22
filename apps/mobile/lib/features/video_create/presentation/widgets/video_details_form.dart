import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/video_create/domain/create_form.dart';
import 'package:nova_app/shared/models/video_view.dart';

/// Visibility values accepted by the API.
const List<String> videoVisibilities = ['PUBLIC', 'FOLLOWERS', 'PRIVATE'];

/// Caption, hashtags, category, description, visibility and comment switch.
///
/// Controlled: [details] is the source of truth, [onChanged] receives edits.
class VideoDetailsForm extends StatefulWidget {
  /// Creates the form.
  const VideoDetailsForm({
    required this.details,
    required this.onChanged,
    required this.categories,
    super.key,
    this.onRetryCategories,
  });

  /// Current values.
  final VideoDetails details;

  /// Called on every edit.
  final ValueChanged<VideoDetails> onChanged;

  /// Categories from `GET /categories`.
  final AsyncValue<List<CategoryView>> categories;

  /// Retry after the categories failed to load.
  final VoidCallback? onRetryCategories;

  @override
  State<VideoDetailsForm> createState() => _VideoDetailsFormState();
}

class _VideoDetailsFormState extends State<VideoDetailsForm> {
  late final TextEditingController _caption = TextEditingController(
    text: widget.details.caption,
  );
  late final TextEditingController _description = TextEditingController(
    text: widget.details.description,
  );
  final TextEditingController _tag = TextEditingController();
  String? _tagError;

  @override
  void dispose() {
    _caption.dispose();
    _description.dispose();
    _tag.dispose();
    super.dispose();
  }

  VideoDetails get _d => widget.details;

  void _addTag() {
    final l10n = context.l10n;
    final tag = Hashtags.normalize(_tag.text);
    if (tag == null) {
      setState(() => _tagError = l10n.createHashtagInvalid);
      return;
    }
    if (!_d.allHashtags.contains(tag)) {
      widget.onChanged(_d.copyWith(hashtags: [..._d.hashtags, tag]));
    }
    _tag.clear();
    setState(() => _tagError = null);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final issues = _d.validate();
    final typed = Hashtags.extract(_d.caption);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        NovaTextField(
          label: l10n.createCaptionLabel,
          hint: l10n.createCaptionHint,
          controller: _caption,
          maxLines: 3,
          maxLength: VideoFieldLimits.caption,
          textCapitalization: TextCapitalization.sentences,
          textInputAction: TextInputAction.newline,
          errorText: issues.contains(DetailsIssue.captionTooLong)
              ? l10n.createCaptionTooLong(VideoFieldLimits.caption)
              : null,
          onChanged: (value) => widget.onChanged(_d.copyWith(caption: value)),
        ),
        const SizedBox(height: NovaSpacing.lg),
        Semantics(
          header: true,
          child: Text(l10n.createHashtags, style: context.text.titleSmall),
        ),
        const SizedBox(height: NovaSpacing.xs),
        Wrap(
          spacing: NovaSpacing.sm,
          runSpacing: NovaSpacing.xs,
          children: [
            for (final tag in _d.hashtags)
              InputChip(
                label: Text('#$tag'),
                onDeleted: () => widget.onChanged(
                  _d.copyWith(
                    hashtags: [
                      for (final t in _d.hashtags)
                        if (t != tag) t,
                    ],
                  ),
                ),
                deleteButtonTooltipMessage: l10n.createRemoveHashtag(tag),
              ),
            for (final tag in typed)
              if (!_d.hashtags.contains(tag)) Chip(label: Text('#$tag')),
          ],
        ),
        NovaTextField(
          label: l10n.createAddHashtag,
          controller: _tag,
          errorText:
              _tagError ??
              (issues.contains(DetailsIssue.tooManyHashtags)
                  ? l10n.createTooManyHashtags(VideoFieldLimits.hashtags)
                  : null),
          textInputAction: TextInputAction.done,
          onFieldSubmitted: (_) => _addTag(),
          suffix: IconButton(
            tooltip: l10n.createAddHashtag,
            onPressed: _addTag,
            icon: const Icon(Icons.add_rounded),
          ),
        ),
        const SizedBox(height: NovaSpacing.lg),
        Semantics(
          header: true,
          child: Text(l10n.createCategory, style: context.text.titleSmall),
        ),
        const SizedBox(height: NovaSpacing.xs),
        _Categories(
          categories: widget.categories,
          selectedId: _d.categoryId,
          onRetry: widget.onRetryCategories,
          onSelected: (id) => widget.onChanged(
            id == null
                ? _d.copyWith(clearCategory: true)
                : _d.copyWith(categoryId: id),
          ),
        ),
        const SizedBox(height: NovaSpacing.lg),
        NovaTextField(
          label: l10n.createDescriptionLabel,
          controller: _description,
          maxLines: 4,
          maxLength: VideoFieldLimits.description,
          textCapitalization: TextCapitalization.sentences,
          textInputAction: TextInputAction.newline,
          errorText: issues.contains(DetailsIssue.descriptionTooLong)
              ? l10n.createDescriptionTooLong(VideoFieldLimits.description)
              : null,
          onChanged: (value) =>
              widget.onChanged(_d.copyWith(description: value)),
        ),
        const SizedBox(height: NovaSpacing.lg),
        Semantics(
          header: true,
          child: Text(l10n.createVisibility, style: context.text.titleSmall),
        ),
        RadioGroup<String>(
          groupValue: _d.visibility,
          onChanged: (value) {
            if (value != null) widget.onChanged(_d.copyWith(visibility: value));
          },
          child: Column(
            children: [
              for (final value in videoVisibilities)
                RadioListTile<String>(
                  value: value,
                  contentPadding: EdgeInsets.zero,
                  title: Text(_visibilityLabel(l10n, value)),
                  subtitle: Text(_visibilityHint(l10n, value)),
                ),
            ],
          ),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: _d.allowComments,
          title: Text(l10n.createAllowComments),
          onChanged: (value) =>
              widget.onChanged(_d.copyWith(allowComments: value)),
        ),
      ],
    );
  }

  static String _visibilityLabel(AppLocalizations l10n, String value) =>
      switch (value) {
        'FOLLOWERS' => l10n.visibilityFollowers,
        'PRIVATE' => l10n.visibilityPrivate,
        _ => l10n.visibilityPublic,
      };

  static String _visibilityHint(AppLocalizations l10n, String value) =>
      switch (value) {
        'FOLLOWERS' => l10n.visibilityFollowersHint,
        'PRIVATE' => l10n.visibilityPrivateHint,
        _ => l10n.visibilityPublicHint,
      };
}

class _Categories extends StatelessWidget {
  const _Categories({
    required this.categories,
    required this.selectedId,
    required this.onSelected,
    required this.onRetry,
  });

  final AsyncValue<List<CategoryView>> categories;
  final String? selectedId;
  final ValueChanged<String?> onSelected;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return categories.when(
      loading: () => const Padding(
        padding: EdgeInsets.all(NovaSpacing.sm),
        child: LinearProgressIndicator(),
      ),
      error: (_, _) => Row(
        children: [
          Expanded(child: Text(l10n.createCategoriesFailed)),
          TextButton(onPressed: onRetry, child: Text(l10n.commonRetry)),
        ],
      ),
      data: (value) => Wrap(
        spacing: NovaSpacing.sm,
        runSpacing: NovaSpacing.xs,
        children: [
          for (final category in value)
            NovaChip(
              label: category.name,
              selected: category.id == selectedId,
              onSelected: (selected) =>
                  onSelected(selected ? category.id : null),
            ),
        ],
      ),
    );
  }
}
