import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/app/nova_app.dart';
import 'package:nova_app/features/auth/presentation/screens/login_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/register_screen.dart';
import 'package:nova_app/features/design_gallery/presentation/screens/design_gallery_screen.dart';

import '../support/fixtures.dart';
import '../support/harness.dart';

/// Accessibility guidelines on the real screens in light/dark and LTR/RTL.
///
/// * Tap-target size and labelling are layout based, so they run for every
///   variant.
/// * `textContrastGuideline` measures rendered pixels. The test engine draws
///   Arabic with placeholder glyphs, which makes that heuristic meaningless
///   there, so it only runs for English; the palette itself is verified
///   numerically (all text/background pairs ≥ 4.5:1) in
///   `test/core/theme/theme_test.dart`.
void main() {
  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  void useSize(WidgetTester tester) {
    tester.view.physicalSize = const Size(400, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
  }

  Future<void> expectAccessible(
    WidgetTester tester, {
    required bool checkContrast,
  }) async {
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
    if (checkContrast) {
      await expectLater(tester, meetsGuideline(textContrastGuideline));
    }
  }

  for (final dark in [false, true]) {
    for (final locale in ['en', 'ar']) {
      final variant = '${dark ? 'dark' : 'light'}/$locale';
      final preferences = {
        'nova.pref.onboardingSeen': true,
        'nova.pref.themeMode': dark ? 'dark' : 'light',
        'nova.pref.locale': locale,
      };

      testWidgets('login screen is accessible ($variant)', (tester) async {
        final handle = tester.ensureSemantics();
        useSize(tester);
        final h = await TestHarness.create(preferences: preferences);
        await tester.pumpWidget(
          ProviderScope(
            retry: (_, _) => null,
            overrides: h.overrides,
            child: const NovaApp(),
          ),
        );
        await settle(tester);
        expect(find.byType(LoginScreen), findsOneWidget);
        await expectAccessible(tester, checkContrast: locale == 'en');
        handle.dispose();
      });

      testWidgets('signed-in shell + bottom bar is accessible ($variant)', (
        tester,
      ) async {
        final handle = tester.ensureSemantics();
        useSize(tester);
        final h = await TestHarness.create(
          tokens: seededTokens,
          preferences: preferences,
        );
        signedInRoutes(h);
        await tester.pumpWidget(
          ProviderScope(
            retry: (_, _) => null,
            overrides: h.overrides,
            child: const NovaApp(),
          ),
        );
        await settle(tester);
        await expectAccessible(tester, checkContrast: locale == 'en');
        handle.dispose();
      });
    }
  }

  testWidgets('register screen is accessible (dark/ar)', (tester) async {
    final handle = tester.ensureSemantics();
    useSize(tester);
    final h = await TestHarness.create();
    await tester.pumpWidget(
      h.app(
        child: const RegisterScreen(),
        locale: const Locale('ar'),
        brightness: Brightness.dark,
      ),
    );
    await settle(tester);
    await expectAccessible(tester, checkContrast: false);
    handle.dispose();
  });

  testWidgets('design gallery exposes labelled controls (light)', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    useSize(tester);
    final h = await TestHarness.create();
    await tester.pumpWidget(h.app(child: const DesignGalleryScreen()));
    await settle(tester);
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    handle.dispose();
  });
}
