import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/nova_network_image.dart';
import 'package:nova_app/core/design_system/nova_press_scale.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/number_format.dart';

/// Cover tile for a video in grids and lists (profile, search, related).
///
/// * The tile keeps [aspectRatio] (default 3:4 portrait) regardless of the
///   thumbnail's own size – the image is cropped with `BoxFit.cover`, never
///   stretched.
/// * Shows the duration badge (top-end) and view count (bottom-start) over a
///   scrim that keeps them legible on any cover.
/// * One merged semantics node: `caption, 1.2K views, Duration 0:42`.
///
/// Stateless and player-free: pass plain values from `VideoView`.
class VideoThumbnailCard extends StatelessWidget {
  /// Creates a thumbnail card.
  const VideoThumbnailCard({
    super.key,
    this.thumbnailUrl,
    this.duration,
    this.viewCount,
    this.caption,
    this.aspectRatio = 3 / 4,
    this.onTap,
    this.heroTag,
  });

  /// Cover image; a tonal placeholder is shown when `null` or on error.
  final String? thumbnailUrl;

  /// Video length (badge hidden when `null`).
  final Duration? duration;

  /// Views (counter hidden when `null`).
  final int? viewCount;

  /// Accessibility description (usually the video caption).
  final String? caption;

  /// Width / height of the tile.
  final double aspectRatio;

  /// Tap handler (adds button semantics).
  final VoidCallback? onTap;

  /// Makes the cover fly to the full-screen page with the same tag
  /// (`videoHeroTag`).
  final Object? heroTag;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final nova = context.nova;
    final scheme = context.colors;
    final url = thumbnailUrl;
    final views = viewCount;
    final length = duration;

    final label = [
      if (caption != null && caption!.isNotEmpty) caption!,
      if (views != null) l10n.videoViewsCount(views),
      if (length != null)
        l10n.videoDurationSemantics(formatVideoDuration(length)),
    ].join(', ');

    return Semantics(
      button: onTap != null,
      label: label.isEmpty ? null : label,
      excludeSemantics: true,
      onTap: onTap,
      child: AspectRatio(
        aspectRatio: aspectRatio,
        child: NovaPressScale(
          enabled: onTap != null,
          child: ClipRRect(
            borderRadius: NovaRadii.mdAll,
            child: Material(
              color: scheme.surfaceContainerHighest,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  if (url != null && url.isNotEmpty)
                    _flying(
                      NovaNetworkImage(
                        url: url,
                        fallback: (_) => const _CoverPlaceholder(),
                      ),
                    )
                  else
                    const _CoverPlaceholder(),
                  if (views != null)
                    PositionedDirectional(
                      start: 0,
                      end: 0,
                      bottom: 0,
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          gradient: LinearGradient(
                            begin: Alignment.bottomCenter,
                            end: Alignment.topCenter,
                            colors: [
                              nova.videoScrim,
                              nova.videoScrim.withValues(alpha: 0),
                            ],
                          ),
                        ),
                        child: Padding(
                          padding: const EdgeInsetsDirectional.fromSTEB(
                            NovaSpacing.sm,
                            NovaSpacing.xl,
                            NovaSpacing.sm,
                            NovaSpacing.sm,
                          ),
                          child: Row(
                            children: [
                              Icon(
                                Icons.play_arrow_rounded,
                                size: 16,
                                color: nova.onVideo,
                              ),
                              const SizedBox(width: NovaSpacing.xxs),
                              Flexible(
                                child: Text(
                                  formatCompactCount(
                                    views,
                                    locale: Localizations.localeOf(context)
                                        .toLanguageTag(),
                                  ),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: context.text.labelMedium?.copyWith(
                                    color: nova.onVideo,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  if (length != null)
                    PositionedDirectional(
                      top: NovaSpacing.sm,
                      end: NovaSpacing.sm,
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          color: nova.videoScrim,
                          borderRadius: BorderRadius.circular(NovaRadii.xs),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: NovaSpacing.sm,
                            vertical: NovaSpacing.xxs,
                          ),
                          // Clock readout: always left-to-right, Latin digits.
                          child: Directionality(
                            textDirection: TextDirection.ltr,
                            child: Text(
                              formatVideoDuration(length),
                              style: context.text.labelSmall?.copyWith(
                                color: nova.onVideo,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  // Above the picture, so the ripple shows.
                  Material(
                    type: MaterialType.transparency,
                    child: InkWell(onTap: onTap),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _flying(Widget cover) {
    final tag = heroTag;
    return tag == null ? cover : Hero(tag: tag, child: cover);
  }
}

class _CoverPlaceholder extends StatelessWidget {
  const _CoverPlaceholder();

  @override
  Widget build(BuildContext context) => Center(
    child: Icon(
      Icons.movie_outlined,
      size: 32,
      color: context.colors.onSurfaceVariant,
    ),
  );
}
