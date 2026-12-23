import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/nova_network_image.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Small "verified" check badge.
class NovaVerifiedBadge extends StatelessWidget {
  /// Creates the badge with a given [size].
  const NovaVerifiedBadge({super.key, this.size = 16});

  /// Diameter in dp.
  final double size;

  @override
  Widget build(BuildContext context) => Semantics(
    label: context.l10n.verifiedBadge,
    child: ExcludeSemantics(
      child: Icon(
        Icons.verified_rounded,
        size: size,
        color: context.nova.verified,
      ),
    ),
  );
}

/// Circular user avatar: network image → skeleton while loading → initials
/// fallback (also when [imageUrl] is null or fails).
///
/// The fallback colour is derived from [name] so every user keeps the same
/// colour across screens. [isVerified] overlays a badge at the bottom-end.
class NovaAvatar extends StatelessWidget {
  /// Creates an avatar.
  const NovaAvatar({
    required this.name,
    super.key,
    this.imageUrl,
    this.size = 40,
    this.isVerified = false,
    this.semanticLabel,
  });

  /// Display name (used for initials and the accessibility label).
  final String name;

  /// Remote picture; `null` shows initials.
  final String? imageUrl;

  /// Diameter in dp.
  final double size;

  /// Shows a verified badge.
  final bool isVerified;

  /// Overrides the default "Profile picture of {name}" label.
  final String? semanticLabel;

  /// Up to two initials of [name] (`"Ada Lovelace"` → `AL`, `"سارة"` → `س`).
  static String initialsOf(String name) {
    final words = name
        .trim()
        .split(RegExp(r'\s+'))
        .where((w) => w.isNotEmpty)
        .map((w) => w.startsWith('@') ? w.substring(1) : w)
        .where((w) => w.isNotEmpty)
        .toList();
    if (words.isEmpty) return '?';
    String first(String w) => String.fromCharCode(w.runes.first).toUpperCase();
    return words.length == 1
        ? first(words.first)
        : first(words.first) + first(words[1]);
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final palette = [
      (scheme.primaryContainer, scheme.onPrimaryContainer),
      (scheme.secondaryContainer, scheme.onSecondaryContainer),
      (scheme.tertiaryContainer, scheme.onTertiaryContainer),
    ];
    final (background, foreground) =
        palette[name.runes.fold<int>(0, (a, b) => a + b) % palette.length];

    final initials = ExcludeSemantics(
      child: Center(
        child: Text(
          NovaAvatar.initialsOf(name),
          // A picture, not text to read: it stays inside the circle.
          textScaler: TextScaler.noScaling,
          style: TextStyle(
            color: foreground,
            fontSize: size * 0.38,
            fontWeight: FontWeight.w600,
            height: 1,
          ),
        ),
      ),
    );

    final dpr = MediaQuery.devicePixelRatioOf(context);
    final url = imageUrl;
    final circle = ClipOval(
      child: SizedBox.square(
        dimension: size,
        child: ColoredBox(
          color: background,
          child: url == null || url.isEmpty
              ? initials
              : NovaNetworkImage(
                  url: url,
                  width: size,
                  height: size,
                  cacheWidth: (size * dpr).round(),
                  cacheHeight: (size * dpr).round(),
                  fallback: (_) => initials,
                ),
        ),
      ),
    );

    final badgeSize = (size * 0.36).clamp(12.0, 22.0);
    return Semantics(
      container: true,
      image: true,
      label: [
        semanticLabel ?? context.l10n.avatarSemantics(name),
        if (isVerified) context.l10n.verifiedBadge,
      ].join(', '),
      excludeSemantics: true,
      child: SizedBox.square(
        dimension: size,
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            circle,
            if (isVerified)
              PositionedDirectional(
                end: -badgeSize * 0.15,
                bottom: -badgeSize * 0.15,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: scheme.surface,
                    shape: BoxShape.circle,
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(NovaSpacing.xxs / 2),
                    child: Icon(
                      Icons.verified_rounded,
                      size: badgeSize,
                      color: context.nova.verified,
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
