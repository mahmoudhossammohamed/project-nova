import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/media/image_disk_cache.dart';
import 'package:nova_app/core/media/nova_image_provider.dart';

import '../../support/harness.dart';
import '../../support/images.dart';

/// Shows a 400 × 200 picture in a 100 × 100 box and waits for it.
Future<void> _loadImage(WidgetTester tester) async {
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await serveImages(tester, width: 400, height: 200);
  await pumpWrapped(
    tester,
    const SizedBox.square(
      dimension: 100,
      child: NovaNetworkImage(url: 'https://cdn.test/a.png'),
    ),
  );
  expect(find.byType(NovaSkeleton), findsOneWidget);

  await pumpUntil(tester, () => find.byType(NovaSkeleton).evaluate().isEmpty);
  expect(find.byType(NovaSkeleton), findsNothing);
}

void main() {
  testWidgets('decodes for the size of its box, not of the file', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await pumpWrapped(
      tester,
      const SizedBox(
        width: 100,
        height: 50,
        child: NovaNetworkImage(url: 'https://cdn.test/a.jpg'),
      ),
    );
    final image = tester.widget<Image>(find.byType(Image));
    final provider = image.image as NovaImageProvider;
    expect(provider.targetWidth, 224); // 100 × 2, in 32 px steps
    expect(provider.targetHeight, 128);
  });

  test('keeps the aspect ratio and never upscales', () {
    final cache = ImageDiskCache();
    NovaImageProvider provider({required bool cover}) => NovaImageProvider(
      'https://cdn.test/a.jpg',
      cache: cache,
      targetWidth: 128,
      targetHeight: 128,
      cover: cover,
    );

    var size = provider(cover: true).targetSize(400, 200);
    expect((size.width, size.height), (256, 128));
    size = provider(cover: false).targetSize(400, 200);
    expect((size.width, size.height), (128, 64));
    size = provider(cover: true).targetSize(40, 40);
    expect((size.width, size.height), (null, null));
  });

  testWidgets('fades in over the skeleton once loaded', (tester) async {
    await _loadImage(tester);
    final decoded = tester.widget<RawImage>(find.byType(RawImage)).image!;
    expect((decoded.width, decoded.height), (256, 128));
  });

  testWidgets('shows an earlier decode while a new size loads', (tester) async {
    await _loadImage(tester);
    await pumpWrapped(
      tester,
      const Padding(
        padding: EdgeInsets.zero,
        child: SizedBox.square(
          dimension: 200,
          child: NovaNetworkImage(url: 'https://cdn.test/a.png'),
        ),
      ),
    );
    expect(find.byType(NovaSkeleton), findsNothing);
    final widths = tester
        .widgetList<RawImage>(find.byType(RawImage))
        .map((raw) => raw.image?.width);
    expect(widths, contains(256)); // the 100 px box's decode
  });

  testWidgets('another URL does not keep showing the old picture', (
    tester,
  ) async {
    await _loadImage(tester);
    ImageDiskCache.instance = ImageDiskCache(
      directory: () => Future.error(UnsupportedError('No disk in tests')),
      fetch: (_) => Completer<FetchedImage>().future, // never arrives
    );
    await pumpWrapped(
      tester,
      const SizedBox.square(
        dimension: 100,
        child: NovaNetworkImage(url: 'https://cdn.test/b.png'),
      ),
    );
    expect(find.byType(NovaSkeleton), findsOneWidget);
    final pictures = tester
        .widgetList<RawImage>(find.byType(RawImage))
        .where((raw) => raw.image != null);
    expect(pictures, isEmpty);
  });

  testWidgets('a download that is not a picture is not kept', (tester) async {
    final root = Directory.systemTemp.createTempSync('nova_images');
    addTearDown(() => root.deleteSync(recursive: true));
    final cache = ImageDiskCache(
      directory: () async => root,
      fetch: (_) async => FetchedImage(Uint8List(100)),
    );
    await tester.runAsync(() async {
      final failed = Completer<void>();
      NovaImageProvider('https://cdn.test/error.png', cache: cache)
          .resolve(ImageConfiguration.empty)
          .addListener(
            ImageStreamListener(
              (_, _) {},
              onError: (_, _) => failed.complete(),
            ),
          );
      await failed.future;
    });
    expect(root.listSync().whereType<File>(), isEmpty);
  });

  testWidgets('with reduce motion the picture appears without a fade', (
    tester,
  ) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await _loadImage(tester);
    expect(tester.takeException(), isNull);
    final fade = tester.widget<AnimatedOpacity>(find.byType(AnimatedOpacity));
    expect((fade.opacity, fade.duration), (1, Duration.zero));
  });

  testWidgets('shows the fallback for a missing URL without loading', (
    tester,
  ) async {
    await pumpWrapped(
      tester,
      const SizedBox.square(dimension: 40, child: NovaNetworkImage(url: '')),
    );
    expect(find.byIcon(Icons.image_not_supported_outlined), findsOneWidget);
    expect(find.byType(Image), findsNothing);
  });
}
