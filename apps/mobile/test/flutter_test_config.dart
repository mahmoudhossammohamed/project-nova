import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/media/image_disk_cache.dart';

/// Runs around every test file. Widget tests run in fake time, where real
/// file I/O never completes, so images skip the disk and go straight to the
/// (mocked) HTTP client. The disk cache has its own tests.
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  setUp(() {
    ImageDiskCache.instance = ImageDiskCache(
      directory: () => Future.error(UnsupportedError('No disk in tests')),
    );
  });
  await testMain();
}
