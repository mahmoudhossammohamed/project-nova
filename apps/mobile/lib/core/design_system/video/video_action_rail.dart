import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/nova_press_scale.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/number_format.dart';

/// Vertical like / comment / save / share column that sits over a video.
///
/// Stateless and **optimistic-update friendly**: the rail only renders the
/// values you give it. On tap, flip `isLiked` and adjust the count in your
/// notifier immediately, call the API, and roll back on failure:
///
/// ```dart
/// VideoActionRail(
///   likeCount: video.stats.likes,
///   isLiked: video.viewer.liked,
///   commentCount: video.stats.comments,
///   saveCount: video.stats.saves,
///   isSaved: video.viewer.saved,
///   shareCount: video.stats.shares,
///   onLike: () => notifier.toggleLike(video.id),
///   onComment: () => openComments(video.id),
///   onSave: () => notifier.toggleSave(video.id),
///   onShare: () => share(video.id),
/// )
/// ```
///
/// Each button is a ≥ 48 dp target. Screen readers hear
/// "Like, 1.2K likes" with the toggled state; counts use compact, localised
/// formatting. A `null` callback renders the action disabled.
class VideoActionRail extends StatelessWidget {
  /// Creates the rail.
  const VideoActionRail({
    required this.likeCount,
    required this.commentCount,
    required this.saveCount,
    required this.shareCount,
    super.key,
    this.isLiked = false,
    this.isSaved = false,
    this.onLike,
    this.onComment,
    this.onSave,
    this.onShare,
  });

  /// Total likes.
  final int likeCount;

  /// Total comments.
  final int commentCount;

  /// Total saves.
  final int saveCount;

  /// Total shares.
  final int shareCount;

  /// The viewer has liked the video.
  final bool isLiked;

  /// The viewer has saved the video.
  final bool isSaved;

  /// Like/unlike tap.
  final VoidCallback? onLike;

  /// Opens comments.
  final VoidCallback? onComment;

  /// Save/unsave tap.
  final VoidCallback? onSave;

  /// Opens the share sheet.
  final VoidCallback? onShare;

  /// [action] with a light haptic tick, for the toggles.
  static VoidCallback? _withHaptic(VoidCallback? action) => action == null
      ? null
      : () {
          HapticFeedback.lightImpact();
          action();
        };

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final nova = context.nova;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        VideoRailButton(
          icon: Icons.favorite_border_rounded,
          activeIcon: Icons.favorite_rounded,
          activeColor: nova.like,
          active: isLiked,
          count: likeCount,
          semanticLabel: l10n.videoLikeSemantics(likeCount),
          onTap: _withHaptic(onLike),
        ),
        VideoRailButton(
          icon: Icons.mode_comment_outlined,
          activeIcon: Icons.mode_comment_rounded,
          count: commentCount,
          semanticLabel: l10n.videoCommentSemantics(commentCount),
          onTap: onComment,
        ),
        VideoRailButton(
          icon: Icons.bookmark_border_rounded,
          activeIcon: Icons.bookmark_rounded,
          activeColor: nova.warning,
          active: isSaved,
          count: saveCount,
          semanticLabel: l10n.videoSaveSemantics(saveCount),
          onTap: _withHaptic(onSave),
        ),
        VideoRailButton(
          icon: Icons.ios_share_rounded,
          activeIcon: Icons.ios_share_rounded,
          count: shareCount,
          semanticLabel: l10n.videoShareSemantics(shareCount),
          onTap: onShare,
        ),
      ],
    );
  }
}

/// One button of the [VideoActionRail]: an icon over a compact count.
///
/// Exposed so features can add their own actions (report, duet, …) with the
/// same look, spacing and accessibility behaviour.
class VideoRailButton extends StatelessWidget {
  /// Creates a rail button.
  const VideoRailButton({
    required this.icon,
    required this.semanticLabel,
    super.key,
    this.activeIcon,
    this.activeColor,
    this.active = false,
    this.count,
    this.onTap,
  });

  /// Icon in the normal state.
  final IconData icon;

  /// Icon when [active] (defaults to [icon]).
  final IconData? activeIcon;

  /// Icon colour when [active] (defaults to the video foreground).
  final Color? activeColor;

  /// Toggled state (liked/saved).
  final bool active;

  /// Count shown under the icon; `null` hides it.
  final int? count;

  /// Full spoken label (include the count, e.g. via `videoLikeSemantics`).
  final String semanticLabel;

  /// Tap handler; `null` disables the button.
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final nova = context.nova;
    final enabled = onTap != null;
    final color = active ? (activeColor ?? nova.onVideo) : nova.onVideo;
    final animate = !MediaQuery.disableAnimationsOf(context);
    const shadows = [Shadow(blurRadius: 6, color: Color(0x99000000))];

    return Semantics(
      button: true,
      enabled: enabled,
      toggled: active,
      label: semanticLabel,
      excludeSemantics: true,
      onTap: onTap,
      child: Opacity(
        opacity: enabled ? 1 : 0.5,
        child: NovaPressScale(
          enabled: enabled,
          scale: 0.9,
          child: InkResponse(
            onTap: onTap,
            radius: 32,
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                minWidth: NovaSizes.minTapTarget,
                minHeight: NovaSizes.minTapTarget,
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: NovaSpacing.xs),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AnimatedSwitcher(
                      duration: animate ? NovaMotion.normal : Duration.zero,
                      switchInCurve: Curves.elasticOut,
                      transitionBuilder: (child, animation) =>
                          ScaleTransition(scale: animation, child: child),
                      child: Icon(
                        active ? (activeIcon ?? icon) : icon,
                        key: ValueKey(active),
                        size: 32,
                        color: color,
                        shadows: shadows,
                      ),
                    ),
                    if (count != null)
                      Text(
                        formatCompactCount(
                          count!,
                          locale: Localizations.localeOf(context)
                              .toLanguageTag(),
                        ),
                        style: context.text.labelMedium?.copyWith(
                          color: nova.onVideo,
                          shadows: shadows,
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
