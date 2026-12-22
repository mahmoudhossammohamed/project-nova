import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/app/nova_app.dart';
import 'package:nova_app/core/media/image_disk_cache.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';

import '../support/fixtures.dart';
import '../support/harness.dart';

class _CountingCache extends ImageDiskCache {
  _CountingCache()
    : super(directory: () => Future.error(UnsupportedError('No disk')));

  int clears = 0;

  @override
  Future<void> clear() async {
    clears++;
  }
}

void main() {
  testWidgets('signing out clears the image cache', (tester) async {
    final cache = _CountingCache();
    ImageDiskCache.instance = cache;
    final h = await TestHarness.create(
      preferences: {'nova.pref.onboardingSeen': true},
      tokens: seededTokens,
    );
    signedInRoutes(h);
    h.http.onJson('POST', '/auth/logout', 204);

    Future<void> settle() async {
      for (var i = 0; i < 8; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
    }

    await tester.pumpWidget(
      ProviderScope(
        retry: (_, _) => null,
        overrides: h.overrides,
        child: const NovaApp(),
      ),
    );
    await settle();
    expect(cache.clears, 0);

    final container = ProviderScope.containerOf(
      tester.element(find.byType(NovaApp)),
    );
    unawaited(container.read(authControllerProvider.notifier).logout());
    await settle();
    expect(cache.clears, 1);
  });
}
