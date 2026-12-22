import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/nova_avatar.dart';
import 'package:nova_app/core/design_system/nova_button.dart';
import 'package:nova_app/core/design_system/video/caption_parser.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Audio attribution of a video (`VideoView.sound`).
class VideoSoundInfo {
  /// Creates sound info.
  const VideoSoundInfo({this.title, this.artist, this.isOriginal = false});

  /// Track title.
  final String? title;

  /// Track artist.
  final String? artist;

  /// The creator's own audio.
  final bool isOriginal;

  /// Single-line, localised label, or `null` when there is nothing to show.
  String? label(AppLocalizations l10n, String creatorUsername) {
    if (isOriginal) return l10n.videoSoundOriginal(creatorUsername);
    final parts = [
      title,
      artist,
    ].whereType<String>().where((s) => s.isNotEmpty);
    return parts.isEmpty ? null : parts.join(' – ');
  }
}

/// Bottom-start overlay of a full-screen video: creator row (avatar,
/// `@username`, verified badge, follow button), expandable caption with
/// tappable `#hashtags` / `@mentions`, and the sound line.
///
/// Stateless from the outside – follow state and callbacks come from the
/// feature's notifier – with a tiny internal state for the caption's
/// "more/less" toggle. Text is white with a soft shadow so it stays legible
/// on any frame; put a scrim (see `NovaTheme.videoScrim`) behind it.
///
/// Hide the follow button for the viewer's own videos with
/// `showFollowButton: false`.
class VideoCreatorOverlay extends StatefulWidget {
  /// Creates the overlay.
  const VideoCreatorOverlay({
    required this.username,
    super.key,
    this.displayName,
    this.avatarUrl,
    this.isVerified = false,
    this.isFollowing = false,
    this.showFollowButton = true,
    this.onFollowTap,
    this.onCreatorTap,
    this.caption,
    this.onHashtagTap,
    this.onMentionTap,
    this.sound,
    this.collapsedMaxLines = 2,
  });

  /// Creator username without `@`.
  final String username;

  /// Creator display name (used for the avatar initials).
  final String? displayName;

  /// Creator avatar URL.
  final String? avatarUrl;

  /// Shows the verified badge.
  final bool isVerified;

  /// The viewer follows the creator (button reads "Following").
  final bool isFollowing;

  /// Hide for the viewer's own videos.
  final bool showFollowButton;

  /// Follow/unfollow tap; `null` disables the button.
  final VoidCallback? onFollowTap;

  /// Opens the creator profile (avatar + name row).
  final VoidCallback? onCreatorTap;

  /// Video caption.
  final String? caption;

  /// Called with the hashtag *without* `#`.
  final ValueChanged<String>? onHashtagTap;

  /// Called with the username *without* `@`.
  final ValueChanged<String>? onMentionTap;

  /// Sound attribution.
  final VideoSoundInfo? sound;

  /// Lines shown before "more".
  final int collapsedMaxLines;

  /// Captions longer than this (or with line breaks) get a "more" toggle.
  static const int collapseThreshold = 90;

  @override
  State<VideoCreatorOverlay> createState() => _VideoCreatorOverlayState();
}

class _VideoCreatorOverlayState extends State<VideoCreatorOverlay> {
  bool _expanded = false;
  final List<TapGestureRecognizer> _recognizers = [];

  @override
  void dispose() {
    _disposeRecognizers();
    super.dispose();
  }

  void _disposeRecognizers() {
    for (final r in _recognizers) {
      r.dispose();
    }
    _recognizers.clear();
  }

  bool get _collapsible {
    final caption = widget.caption ?? '';
    return caption.length > VideoCreatorOverlay.collapseThreshold ||
        caption.contains('\n');
  }

  List<InlineSpan> _captionSpans(TextStyle base) {
    _disposeRecognizers();
    final bold = base.copyWith(fontWeight: FontWeight.w700);
    return [
      for (final segment in parseCaption(widget.caption ?? ''))
        switch (segment.type) {
          CaptionSegmentType.text => TextSpan(text: segment.text),
          CaptionSegmentType.hashtag => TextSpan(
            text: segment.text,
            style: bold,
            recognizer: _recognizerFor(widget.onHashtagTap, segment.value),
          ),
          CaptionSegmentType.mention => TextSpan(
            text: segment.text,
            style: bold,
            recognizer: _recognizerFor(widget.onMentionTap, segment.value),
          ),
        },
    ];
  }

  TapGestureRecognizer? _recognizerFor(
    ValueChanged<String>? callback,
    String value,
  ) {
    if (callback == null) return null;
    final recognizer = TapGestureRecognizer()..onTap = () => callback(value);
    _recognizers.add(recognizer);
    return recognizer;
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final nova = context.nova;
    const shadows = [Shadow(blurRadius: 6, color: Color(0x99000000))];
    final baseStyle = (context.text.bodyMedium ?? const TextStyle()).copyWith(
      color: nova.onVideo,
      shadows: shadows,
    );
    final caption = widget.caption;
    final soundLabel = widget.sound?.label(l10n, widget.username);
    final followTap = widget.onFollowTap;
    final follow = followTap == null
        ? null
        : () {
            HapticFeedback.lightImpact();
            followTap();
          };

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // The button moves under the name when there isn't room for both
        // (small phones, large text), so the name is never squeezed away.
        Wrap(
          spacing: NovaSpacing.md,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Semantics(
              button: widget.onCreatorTap != null,
              label: '@${widget.username}',
              excludeSemantics: true,
              onTap: widget.onCreatorTap,
              child: InkWell(
                onTap: widget.onCreatorTap,
                borderRadius: BorderRadius.circular(NovaRadii.full),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(
                    minHeight: NovaSizes.minTapTarget,
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      NovaAvatar(
                        name: widget.displayName ?? widget.username,
                        imageUrl: widget.avatarUrl,
                      ),
                      const SizedBox(width: NovaSpacing.sm),
                      Flexible(
                        child: Text(
                          '@${widget.username}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: context.text.titleSmall?.copyWith(
                            color: nova.onVideo,
                            shadows: shadows,
                          ),
                        ),
                      ),
                      if (widget.isVerified) ...[
                        const SizedBox(width: NovaSpacing.xs),
                        Icon(
                          Icons.verified_rounded,
                          size: 16,
                          color: nova.onVideo,
                          semanticLabel: l10n.verifiedBadge,
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
            if (widget.showFollowButton)
              Semantics(
                button: true,
                enabled: widget.onFollowTap != null,
                label: widget.isFollowing
                    ? l10n.videoFollowingSemantics(widget.username)
                    : l10n.videoFollowSemantics(widget.username),
                excludeSemantics: true,
                onTap: follow,
                child: NovaButton(
                  label: widget.isFollowing
                      ? l10n.videoFollowing
                      : l10n.videoFollow,
                  variant: widget.isFollowing
                      ? NovaButtonVariant.secondary
                      : NovaButtonVariant.primary,
                  size: NovaButtonSize.small,
                  expand: false,
                  onPressed: follow,
                ),
              ),
          ],
        ),
        if (caption != null && caption.isNotEmpty) ...[
          const SizedBox(height: NovaSpacing.xs),
          Text.rich(
            TextSpan(children: _captionSpans(baseStyle)),
            style: baseStyle,
            maxLines: _expanded || !_collapsible
                ? null
                : widget.collapsedMaxLines,
            overflow: TextOverflow.ellipsis,
          ),
          if (_collapsible)
            Semantics(
              button: true,
              child: InkWell(
                onTap: () => setState(() => _expanded = !_expanded),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(
                    minHeight: NovaSizes.minTapTarget,
                  ),
                  child: Align(
                    alignment: AlignmentDirectional.centerStart,
                    widthFactor: 1,
                    child: Text(
                      _expanded ? l10n.videoCaptionLess : l10n.videoCaptionMore,
                      style: baseStyle.copyWith(fontWeight: FontWeight.w700),
                    ),
                  ),
                ),
              ),
            ),
        ],
        if (soundLabel != null) ...[
          const SizedBox(height: NovaSpacing.xs),
          Row(
            children: [
              Icon(
                Icons.music_note_rounded,
                size: 16,
                color: nova.onVideo,
                shadows: shadows,
              ),
              const SizedBox(width: NovaSpacing.xs),
              Flexible(
                child: Text(
                  soundLabel,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: baseStyle,
                ),
              ),
            ],
          ),
        ],
      ],
    );
  }
}
