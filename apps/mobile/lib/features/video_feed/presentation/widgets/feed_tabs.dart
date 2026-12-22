import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/shared/video/video_repository.dart';

/// Top switch of the Home feed ("For You", "Following", "Latest").
class FeedTabs extends StatelessWidget {
  /// Creates the switch.
  const FeedTabs({
    required this.selected,
    required this.onSelected,
    required this.color,
    super.key,
  });

  /// Selected feed.
  final FeedKind selected;

  /// Called with the tapped feed.
  final ValueChanged<FeedKind> onSelected;

  /// Text/indicator colour (white over video, theme colour otherwise).
  final Color color;

  static String _label(AppLocalizations l10n, FeedKind kind) => switch (kind) {
    FeedKind.forYou => l10n.feedTabForYou,
    FeedKind.following => l10n.feedTabFollowing,
    FeedKind.latest => l10n.feedTabLatest,
  };

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    const shadows = [Shadow(blurRadius: 6, color: Color(0x99000000))];
    return MediaQuery.withClampedTextScaling(
      maxScaleFactor: NovaSizes.maxChromeTextScale,
      child: Semantics(
        container: true,
        explicitChildNodes: true,
        label: l10n.feedTabsSemantics,
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            for (final kind in FeedKind.values)
              Semantics(
                button: true,
                selected: kind == selected,
                label: _label(l10n, kind),
                excludeSemantics: true,
                onTap: () => onSelected(kind),
                child: InkWell(
                  onTap: () => onSelected(kind),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(
                      minHeight: NovaSizes.minTapTarget,
                      minWidth: NovaSizes.minTapTarget,
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: NovaSpacing.md,
                      ),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Text(
                            _label(l10n, kind),
                            style: context.text.titleSmall?.copyWith(
                              color: kind == selected
                                  ? color
                                  : color.withValues(alpha: 0.65),
                              fontWeight: kind == selected
                                  ? FontWeight.w800
                                  : FontWeight.w600,
                              shadows: shadows,
                            ),
                          ),
                          const SizedBox(height: 2),
                          AnimatedContainer(
                            duration: NovaMotion.fast,
                            height: 2,
                            width: kind == selected ? 20 : 0,
                            color: color,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
