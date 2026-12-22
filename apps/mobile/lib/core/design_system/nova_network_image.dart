import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/nova_skeleton.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Network image with a skeleton while loading, a fade-in, and a neutral
/// fallback when the request fails. Never stretches: pick [fit] explicitly.
///
/// Decodes at display size ([cacheWidth]/[cacheHeight]) to save memory – pass
/// the *physical* pixel size for large images.
class NovaNetworkImage extends StatelessWidget {
  /// Creates the image.
  const NovaNetworkImage({
    required this.url,
    super.key,
    this.fit = BoxFit.cover,
    this.width,
    this.height,
    this.cacheWidth,
    this.cacheHeight,
    this.fallback,
  });

  /// Image URL.
  final String url;

  /// How the image fills its box (default: cover, never stretch).
  final BoxFit fit;

  /// Optional fixed width.
  final double? width;

  /// Optional fixed height.
  final double? height;

  /// Decode width in physical pixels.
  final int? cacheWidth;

  /// Decode height in physical pixels.
  final int? cacheHeight;

  /// Shown when loading fails (defaults to a tonal placeholder icon).
  final WidgetBuilder? fallback;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Image.network(
      url,
      fit: fit,
      width: width,
      height: height,
      cacheWidth: cacheWidth,
      cacheHeight: cacheHeight,
      excludeFromSemantics: true,
      gaplessPlayback: true,
      frameBuilder: (context, child, frame, wasSynchronouslyLoaded) {
        if (wasSynchronouslyLoaded) return child;
        return AnimatedOpacity(
          opacity: frame == null ? 0 : 1,
          duration: NovaMotion.normal,
          curve: NovaMotion.standard,
          child: child,
        );
      },
      loadingBuilder: (context, child, progress) {
        if (progress == null) return child;
        return SizedBox(
          width: width,
          height: height,
          child: const NovaSkeleton.expand(),
        );
      },
      errorBuilder: (context, error, stackTrace) =>
          fallback?.call(context) ??
          ColoredBox(
            color: scheme.surfaceContainerHighest,
            child: SizedBox(
              width: width,
              height: height,
              child: Center(
                child: Icon(
                  Icons.image_not_supported_outlined,
                  color: scheme.onSurfaceVariant,
                ),
              ),
            ),
          ),
    );
  }
}
