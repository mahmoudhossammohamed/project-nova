import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/app/nova_app.dart';
import 'package:nova_app/features/video_feed/presentation/widgets/feed_tabs.dart';

import '../support/fixtures.dart';
import '../support/harness.dart';

/// Widths only mean something with the app's own fonts (the test font draws
/// every glyph one em wide).
Future<void> _loadFonts() async {
  for (final (family, dir, name) in [
    ('Inter', 'inter', 'Inter'),
    ('IBM Plex Sans Arabic', 'ibm_plex_sans_arabic', 'IBMPlexSansArabic'),
  ]) {
    final loader = FontLoader(family);
    for (final weight in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
      final bytes = File('assets/fonts/$dir/$name-$weight.ttf')
          .readAsBytesSync();
      loader.addFont(Future.value(ByteData.sublistView(bytes)));
    }
    await loader.load();
  }
}

/// Small phones with large text: the Home shell (feed tabs, stories tray and
/// bottom bar) must not overflow. Any overflow fails the test.
void main() {
  setUpAll(_loadFonts);

  for (final locale in ['en', 'ar']) {
    testWidgets('home fits 320 × 568 with 2× text ($locale)', (tester) async {
      final handle = tester.ensureSemantics();
      tester.view.physicalSize = const Size(320, 568);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      final h = await TestHarness.create(
        tokens: seededTokens,
        preferences: {
          'nova.pref.onboardingSeen': true,
          'nova.pref.locale': locale,
        },
      );
      signedInRoutes(h);
      h.http.onJson('GET', '/stories/feed', 200, {
        'items': [
          {
            'user': {'id': 'u2', 'username': 'grace', 'displayName': 'Grace'},
            'hasUnseen': true,
            'stories': <Object?>[],
          },
        ],
      });
      await tester.pumpWidget(
        ProviderScope(
          retry: (_, _) => null,
          overrides: h.overrides,
          child: const NovaApp(),
        ),
      );
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(find.byType(FeedTabs), findsOneWidget);
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      handle.dispose();
    });
  }
}
