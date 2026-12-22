import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/media/media_uploader.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/number_format.dart';
import 'package:nova_app/shared/video/player_handle.dart';

/// Chooses the cover: a frame of the kept range (slider that scrubs the
/// preview) or a custom image.
class CoverPicker extends StatelessWidget {
  /// Creates the picker.
  const CoverPicker({
    required this.player,
    required this.rangeStart,
    required this.rangeEnd,
    required this.coverTime,
    required this.onCoverTime,
    required this.onPickImage,
    required this.onRemoveImage,
    super.key,
    this.coverImage,
  });

  /// Preview player (seeks to the chosen frame).
  final PlayerHandle player;

  /// Start of the selectable range.
  final Duration rangeStart;

  /// End of the selectable range.
  final Duration rangeEnd;

  /// Chosen frame time.
  final Duration coverTime;

  /// Called with the chosen frame time.
  final ValueChanged<Duration> onCoverTime;

  /// "Choose image" button.
  final VoidCallback onPickImage;

  /// "Remove image" button.
  final VoidCallback onRemoveImage;

  /// Custom cover image, when chosen.
  final PickedImage? coverImage;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final min = rangeStart.inMilliseconds.toDouble();
    final max = rangeEnd.inMilliseconds.toDouble();
    final usable = max > min;
    final value = coverTime.inMilliseconds.toDouble().clamp(
      min,
      usable ? max : min,
    );
    final custom = coverImage;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          header: true,
          child: Text(l10n.coverTitle, style: context.text.titleMedium),
        ),
        if (custom != null)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: NovaSpacing.sm),
            child: Row(
              children: [
                ClipRRect(
                  borderRadius: BorderRadius.circular(NovaRadii.sm),
                  child: Image.memory(
                    custom.bytes,
                    width: 64,
                    height: 96,
                    fit: BoxFit.cover,
                    semanticLabel: l10n.coverCustomSemantics,
                  ),
                ),
                const SizedBox(width: NovaSpacing.md),
                Expanded(child: Text(l10n.coverCustomSelected)),
                IconButton(
                  tooltip: l10n.coverRemoveImage,
                  onPressed: onRemoveImage,
                  icon: const Icon(Icons.delete_outline_rounded),
                ),
              ],
            ),
          )
        else ...[
          Slider(
            min: min,
            max: usable ? max : min + 1,
            value: value,
            label: formatVideoDuration(Duration(milliseconds: value.round())),
            semanticFormatterCallback: (v) =>
                formatVideoDuration(Duration(milliseconds: v.round())),
            onChanged: usable
                ? (v) {
                    final time = Duration(milliseconds: v.round());
                    onCoverTime(time);
                    unawaited(player.pause());
                    unawaited(player.seekTo(time));
                  }
                : null,
          ),
          Text(
            l10n.coverFrameAt(
              formatVideoDuration(Duration(milliseconds: value.round())),
            ),
            style: context.text.labelMedium,
          ),
        ],
        const SizedBox(height: NovaSpacing.sm),
        NovaButton(
          label: l10n.coverChooseImage,
          icon: Icons.image_outlined,
          variant: NovaButtonVariant.secondary,
          size: NovaButtonSize.small,
          expand: false,
          onPressed: onPickImage,
        ),
      ],
    );
  }
}
