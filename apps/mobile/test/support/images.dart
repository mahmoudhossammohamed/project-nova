import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/media/image_disk_cache.dart';

/// Makes every image URL load a solid [width] × [height] picture, starting
/// with no decoded pictures.
Future<void> serveImages(
  WidgetTester tester, {
  required int width,
  required int height,
}) async {
  PaintingBinding.instance.imageCache
    ..clear()
    ..clearLiveImages();
  final bytes = (await tester.runAsync(() => _png(width, height)))!;
  ImageDiskCache.instance = ImageDiskCache(
    directory: () => Future.error(UnsupportedError('No disk in tests')),
    fetch: (_) async => FetchedImage(bytes),
  );
}

/// Pumps until [done] holds; decoding happens outside the test's fake clock.
Future<void> pumpUntil(WidgetTester tester, bool Function() done) async {
  for (var i = 0; i < 50 && !done(); i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 10)),
    );
    await tester.pump(const Duration(milliseconds: 100));
  }
}

Future<Uint8List> _png(int width, int height) async {
  final recorder = ui.PictureRecorder();
  Canvas(recorder).drawColor(Colors.teal, BlendMode.src);
  final image = await recorder.endRecording().toImage(width, height);
  final data = await image.toByteData(format: ui.ImageByteFormat.png);
  image.dispose();
  return data!.buffer.asUint8List();
}
