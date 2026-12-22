import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';
import 'package:nova_app/core/media/image_disk_cache.dart';

/// A network image read through [ImageDiskCache] and decoded just large
/// enough for the box it is shown in.
@immutable
class NovaImageProvider extends ImageProvider<NovaImageProvider> {
  /// Creates the provider of [url].
  const NovaImageProvider(
    this.url, {
    required this.cache,
    this.targetWidth,
    this.targetHeight,
    this.cover = true,
  });

  /// Image URL.
  final String url;

  /// Where the bytes come from.
  final ImageDiskCache cache;

  /// Width of the box in physical pixels; `null` leaves it unconstrained.
  final int? targetWidth;

  /// Height of the box in physical pixels; `null` leaves it unconstrained.
  final int? targetHeight;

  /// Decode big enough to cover the box (`BoxFit.cover`) instead of fitting
  /// inside it.
  final bool cover;

  /// The latest decode of each URL (oldest first, bounded), so that another
  /// size of a picture can show it while its own decodes.
  static final Map<String, NovaImageProvider> _decoded = {};

  /// A copy of [url] still decoded in memory, which paints at once.
  static NovaImageProvider? inMemory(String url) {
    final key = _decoded[url];
    if (key == null) return null;
    final status = PaintingBinding.instance.imageCache.statusForKey(key);
    return !status.pending && (status.keepAlive || status.live) ? key : null;
  }

  static void _remember(NovaImageProvider key) {
    _decoded
      ..remove(key.url)
      ..[key.url] = key;
    if (_decoded.length > 200) _decoded.remove(_decoded.keys.first);
  }

  /// Decode size of a [width] × [height] picture: aspect ratio kept and never
  /// upscaled.
  ui.TargetImageSize targetSize(int width, int height) {
    final scales = [
      if (targetWidth case final box?) box / width,
      if (targetHeight case final box?) box / height,
    ];
    if (scales.isEmpty) return const ui.TargetImageSize();
    final scale = scales.reduce(
      (a, b) => cover ? math.max(a, b) : math.min(a, b),
    );
    if (scale >= 1) return const ui.TargetImageSize();
    return ui.TargetImageSize(
      width: (width * scale).ceil(),
      height: (height * scale).ceil(),
    );
  }

  @override
  Future<NovaImageProvider> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture<NovaImageProvider>(this);

  @override
  ImageStreamCompleter loadImage(
    NovaImageProvider key,
    ImageDecoderCallback decode,
  ) => MultiFrameImageStreamCompleter(
    codec: _decode(key, decode),
    scale: 1,
    debugLabel: key.url,
  );

  Future<ui.Codec> _decode(
    NovaImageProvider key,
    ImageDecoderCallback decode,
  ) async {
    try {
      final bytes = await key.cache.load(key.url);
      try {
        final buffer = await ui.ImmutableBuffer.fromUint8List(bytes);
        final codec = await decode(buffer, getTargetSize: key.targetSize);
        _remember(key);
        return codec;
      } on Object {
        // Not a picture (an error page, say): don't keep serving it.
        await key.cache.evict(key.url);
        rethrow;
      }
    } on Object {
      // As NetworkImage does, so that a later build retries the download.
      scheduleMicrotask(() => PaintingBinding.instance.imageCache.evict(key));
      rethrow;
    }
  }

  @override
  bool operator ==(Object other) =>
      other is NovaImageProvider &&
      other.url == url &&
      identical(other.cache, cache) &&
      other.targetWidth == targetWidth &&
      other.targetHeight == targetHeight &&
      other.cover == cover;

  @override
  int get hashCode => Object.hash(url, cache, targetWidth, targetHeight, cover);
}
