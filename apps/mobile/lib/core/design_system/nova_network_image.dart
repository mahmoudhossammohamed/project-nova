import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/nova_skeleton.dart';
import 'package:nova_app/core/media/image_disk_cache.dart';
import 'package:nova_app/core/media/nova_image_provider.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Network image with a skeleton while loading, a soft fade-in and a neutral
/// fallback when the request fails. Never stretches: pick [fit] explicitly.
///
/// Bytes are kept in [ImageDiskCache], and the picture is decoded just large
/// enough for the box it is shown in (never upscaled). Pass [cacheWidth] /
/// [cacheHeight] in *physical* pixels to override that, or [fullResolution]
/// for zoomable viewers. Without a [width] and [height] it measures its box,
/// so it can't be placed where intrinsic sizes are computed.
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
    this.placeholder,
    this.fullResolution = false,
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

  /// Shown while loading (defaults to a skeleton).
  final WidgetBuilder? placeholder;

  /// Decode at the image's own size (zoomable viewers).
  final bool fullResolution;

  @override
  Widget build(BuildContext context) {
    if (url.isEmpty) return _fallback(context);
    if (fullResolution || fit == BoxFit.none) return _image(null, null);
    if (cacheWidth != null || cacheHeight != null) {
      return _image(cacheWidth, cacheHeight);
    }
    final dpr = MediaQuery.devicePixelRatioOf(context);
    final w = width;
    final h = height;
    if (w != null && h != null) return _image(_pixels(w, dpr), _pixels(h, dpr));
    return LayoutBuilder(
      builder: (context, constraints) => _image(
        _pixels(w ?? constraints.maxWidth, dpr),
        _pixels(h ?? constraints.maxHeight, dpr),
      ),
    );
  }

  /// Rounded up to 32 px steps so that small layout changes reuse one decode.
  static int? _pixels(double logical, double dpr) =>
      logical.isFinite && logical > 0 ? (logical * dpr / 32).ceil() * 32 : null;

  Widget _image(int? targetWidth, int? targetHeight) {
    // A copy already decoded at another size covers the wait for this one.
    final preview = NovaImageProvider.inMemory(url);
    return Image(
      // Another URL is another picture: start over rather than keep showing
      // the old one. Gapless playback only bridges a new decode size.
      key: ValueKey(url),
      image: NovaImageProvider(
        url,
        cache: ImageDiskCache.instance,
        targetWidth: targetWidth,
        targetHeight: targetHeight,
        cover: fit != BoxFit.contain && fit != BoxFit.scaleDown,
      ),
      fit: fit,
      width: width,
      height: height,
      excludeFromSemantics: true,
      gaplessPlayback: true,
      frameBuilder: (context, child, frame, wasSynchronouslyLoaded) => _FadeIn(
        loaded: wasSynchronouslyLoaded || frame != null,
        placeholder: SizedBox(
          width: width,
          height: height,
          child: preview != null
              ? Image(image: preview, fit: fit, excludeFromSemantics: true)
              : placeholder?.call(context) ?? const NovaSkeleton.expand(),
        ),
        child: child,
      ),
      errorBuilder: (context, error, stackTrace) => _fallback(context),
    );
  }

  Widget _fallback(BuildContext context) {
    final custom = fallback;
    if (custom != null) return custom(context);
    final scheme = Theme.of(context).colorScheme;
    return ColoredBox(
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
    );
  }
}

/// Fades the picture in over the placeholder once; a later decode of the same
/// image at a new size swaps in without flashing the placeholder again.
class _FadeIn extends StatefulWidget {
  const _FadeIn({
    required this.loaded,
    required this.placeholder,
    required this.child,
  });

  final bool loaded;
  final Widget placeholder;
  final Widget child;

  @override
  State<_FadeIn> createState() => _FadeInState();
}

class _FadeInState extends State<_FadeIn> {
  late bool _shown = widget.loaded;

  /// The fade is over, so the placeholder can go.
  late bool _settled = widget.loaded;

  @override
  void didUpdateWidget(_FadeIn oldWidget) {
    super.didUpdateWidget(oldWidget);
    _shown = _shown || widget.loaded;
  }

  @override
  Widget build(BuildContext context) {
    // With reduce motion the picture swaps in at once: a zero-length animation
    // would call onEnd (and so setState) in the middle of this build.
    final instant = MediaQuery.disableAnimationsOf(context);
    return Stack(
      alignment: Alignment.center,
      fit: StackFit.passthrough,
      children: [
        if (_settled || (instant && _shown))
          const SizedBox.shrink()
        else
          widget.placeholder,
        AnimatedOpacity(
          opacity: _shown ? 1 : 0,
          duration: instant ? Duration.zero : NovaMotion.normal,
          curve: NovaMotion.standard,
          onEnd: instant ? null : () => setState(() => _settled = true),
          child: widget.child,
        ),
      ],
    );
  }
}
