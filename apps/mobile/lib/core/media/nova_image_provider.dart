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
      if (bytes.isEmpty) throw StateError('Empty image: ${key.url}');
      final buffer = await ui.ImmutableBuffer.fromUint8List(bytes);
      return await decode(buffer, getTargetSize: key.targetSize);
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
