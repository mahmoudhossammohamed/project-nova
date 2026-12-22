import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/number_format.dart';
import 'package:nova_app/features/video_create/domain/create_form.dart';
import 'package:nova_app/shared/video/player_handle.dart';

/// Range selector over the video duration with a looping preview of the kept
/// part. Produces the `trimStartMs` / `trimEndMs` sent to the server (which
/// does the actual cut).
class TrimEditor extends StatefulWidget {
  /// Creates the editor; [player] must already be initialised on the clip.
  const TrimEditor({
    required this.player,
    required this.total,
    required this.start,
    required this.end,
    required this.maxClip,
    required this.onChanged,
    super.key,
  });

  /// Preview player.
  final PlayerHandle player;

  /// Full length of the file.
  final Duration total;

  /// Start of the kept range.
  final Duration start;

  /// End of the kept range.
  final Duration end;

  /// Longest allowed range.
  final Duration maxClip;

  /// Called with the new range.
  final void Function(Duration start, Duration end) onChanged;

  @override
  State<TrimEditor> createState() => _TrimEditorState();
}

class _TrimEditorState extends State<TrimEditor> {
  @override
  void initState() {
    super.initState();
    widget.player.addListener(_loopPreview);
  }

  @override
  void didUpdateWidget(TrimEditor oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.player != widget.player) {
      oldWidget.player.removeListener(_loopPreview);
      widget.player.addListener(_loopPreview);
    }
  }

  @override
  void dispose() {
    widget.player.removeListener(_loopPreview);
    super.dispose();
  }

  /// Keeps the preview inside the kept range.
  void _loopPreview() {
    final snap = widget.player.value;
    if (!snap.isInitialized) return;
    if (snap.position >= widget.end || snap.position < widget.start) {
      unawaited(widget.player.seekTo(widget.start));
    }
  }

  void _onChanged(RangeValues values) {
    final min = VideoFieldLimits.minClip.inMilliseconds.toDouble();
    final max = widget.maxClip.inMilliseconds.toDouble();
    var start = values.start;
    var end = values.end;
    final startMoved = start != widget.start.inMilliseconds;
    if (end - start < min) {
      if (startMoved) {
        start = end - min;
      } else {
        end = start + min;
      }
    }
    if (end - start > max) {
      if (startMoved) {
        end = start + max;
      } else {
        start = end - max;
      }
    }
    final total = widget.total.inMilliseconds.toDouble();
    start = start.clamp(0, total);
    end = end.clamp(start, total);
    final newStart = Duration(milliseconds: start.round());
    final newEnd = Duration(milliseconds: end.round());
    widget.onChanged(newStart, newEnd);
    unawaited(widget.player.seekTo(startMoved ? newStart : newEnd - min.ms));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final totalMs = widget.total.inMilliseconds.toDouble();
    final selected = widget.end - widget.start;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Semantics(
                header: true,
                child: Text(l10n.trimTitle, style: context.text.titleMedium),
              ),
            ),
            ValueListenableBuilder<PlayerSnapshot>(
              valueListenable: widget.player,
              builder: (context, snap, _) => IconButton(
                tooltip: snap.isPlaying ? l10n.feedPause : l10n.feedPlay,
                constraints: const BoxConstraints(
                  minWidth: NovaSizes.minTapTarget,
                  minHeight: NovaSizes.minTapTarget,
                ),
                onPressed: () => unawaited(
                  snap.isPlaying ? widget.player.pause() : widget.player.play(),
                ),
                icon: Icon(
                  snap.isPlaying
                      ? Icons.pause_rounded
                      : Icons.play_arrow_rounded,
                ),
              ),
            ),
          ],
        ),
        RangeSlider(
          max: totalMs <= 0 ? 1 : totalMs,
          values: RangeValues(
            widget.start.inMilliseconds.toDouble(),
            widget.end.inMilliseconds.toDouble().clamp(
              0,
              totalMs <= 0 ? 1 : totalMs,
            ),
          ),
          labels: RangeLabels(
            formatVideoDuration(widget.start),
            formatVideoDuration(widget.end),
          ),
          semanticFormatterCallback: (value) =>
              formatVideoDuration(Duration(milliseconds: value.round())),
          onChanged: widget.total > Duration.zero ? _onChanged : null,
        ),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(
              formatVideoDuration(widget.start),
              style: context.text.labelMedium,
            ),
            Semantics(
              liveRegion: true,
              child: Text(
                l10n.trimSelected(formatVideoDuration(selected)),
                style: context.text.labelLarge,
              ),
            ),
            Text(
              formatVideoDuration(widget.end),
              style: context.text.labelMedium,
            ),
          ],
        ),
        if (widget.total > widget.maxClip)
          Padding(
            padding: const EdgeInsets.only(top: NovaSpacing.xs),
            child: Text(
              l10n.trimMaxHint(formatVideoDuration(widget.maxClip)),
              style: context.text.bodySmall?.copyWith(
                color: context.colors.onSurfaceVariant,
              ),
            ),
          ),
      ],
    );
  }
}

extension on num {
  Duration get ms => Duration(milliseconds: toInt());
}
