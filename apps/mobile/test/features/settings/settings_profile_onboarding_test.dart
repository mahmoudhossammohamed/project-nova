import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/app/nova_app.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

void main() {
  const seen = {'nova.pref.onboardingSeen': true};

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  void phoneSize(WidgetTester tester) {
    tester.view.physicalSize = const Size(400, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
  }

  Future<TestHarness> openSettings(
    WidgetTester tester, {
    Map<String, Object?>? me,
  }) async {
    phoneSize(tester);
    final h = await TestHarness.create(preferences: seen, tokens: seededTokens);
    signedInRoutes(h, me: me);
    await tester.pumpWidget(
      ProviderScope(
        retry: (_, _) => null,
        overrides: h.overrides,
        child: const NovaApp(),
      ),
    );
    await settle(tester);
    await tester.tap(find.text('Profile'));
    await settle(tester);
    await tester.tap(find.byTooltip('Settings'));
    await settle(tester);
    return h;
  }

  Future<void> scrollTo(WidgetTester tester, Finder finder) =>
      tester.scrollUntilVisible(
        finder,
        200,
        scrollable: find.byType(Scrollable).first,
      );

  group('Settings', () {
    testWidgets('theme choice is applied and persisted', (tester) async {
      final h = await openSettings(tester);

      await tester.tap(find.text('Theme'));
      await settle(tester);
      await tester.tap(find.text('Dark'));
      await settle(tester);

      expect(h.prefs.getString('nova.pref.themeMode'), 'dark');
      final app = tester.widget<MaterialApp>(find.byType(MaterialApp));
      expect(app.themeMode, ThemeMode.dark);
    });

    testWidgets('switching to Arabic flips the layout and is persisted', (
      tester,
    ) async {
      final h = await openSettings(tester);
      await tester.tap(find.text('Language'));
      await settle(tester);
      await tester.tap(find.text('العربية'));
      await settle(tester);

      expect(h.prefs.getString('nova.pref.locale'), 'ar');
      expect(find.text('الإعدادات'), findsWidgets);
      final direction = Directionality.of(
        tester.element(find.byType(Scaffold).first),
      );
      expect(direction, TextDirection.rtl);
    });

    testWidgets('shows the verified status and the app version', (
      tester,
    ) async {
      await openSettings(tester);
      expect(find.text('Verified'), findsOneWidget);
      await scrollTo(tester, find.text('Version 1.2.3 (45)'));
      expect(find.text('Version 1.2.3 (45)'), findsOneWidget);
    });

    testWidgets('an unverified email offers verification', (tester) async {
      await openSettings(tester, me: meJson(emailVerified: false));
      expect(find.text('Verify email'), findsOneWidget);
      await tester.tap(find.text('Verify email'));
      await settle(tester);
      expect(find.text('Verify your email'), findsWidgets);
    });

    testWidgets('without the verification feature it is just a status', (
      tester,
    ) async {
      phoneSize(tester);
      final h = await TestHarness.create(
        preferences: seen,
        tokens: seededTokens,
      );
      signedInRoutes(h, me: meJson(emailVerified: false));
      h.http.onJson('GET', '/config', 200, {
        'features': {'verification': false},
      });
      await tester.pumpWidget(
        ProviderScope(
          retry: (_, _) => null,
          overrides: h.overrides,
          child: const NovaApp(),
        ),
      );
      await settle(tester);
      await tester.tap(find.text('Profile'));
      await settle(tester);
      await tester.tap(find.byTooltip('Settings'));
      await settle(tester);
      expect(find.text('Not verified'), findsOneWidget);
      expect(find.text('Verify email'), findsNothing);
    });

    testWidgets('sign out asks for confirmation, then returns to sign-in', (
      tester,
    ) async {
      final h = await openSettings(tester);
      h.http.onJson('POST', '/auth/logout', 204);
      await scrollTo(tester, find.text('Sign out'));

      await tester.tap(find.text('Sign out'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(h.http.requestsTo('POST', '/auth/logout'), isEmpty);

      await tester.tap(find.text('Sign out'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Sign out').last);
      await settle(tester);

      expect(h.http.requestsTo('POST', '/auth/logout'), hasLength(1));
      expect(await h.tokenStore.read(), isNull);
      expect(find.text('Welcome back'), findsOneWidget);
    });

    testWidgets('sign out of all devices calls the server', (tester) async {
      final h = await openSettings(tester);
      h.http.onJson('POST', '/auth/logout-all', 204);
      await scrollTo(tester, find.text('Sign out of all devices'));
      await tester.tap(find.text('Sign out of all devices'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Sign out of all devices').last);
      await settle(tester);

      expect(h.http.requestsTo('POST', '/auth/logout-all'), hasLength(1));
      expect(await h.tokenStore.read(), isNull);
      expect(find.text('Welcome back'), findsOneWidget);
    });

    testWidgets('delete account opens the explanation screen', (tester) async {
      await openSettings(tester);
      await scrollTo(tester, find.text('Delete account'));
      await tester.drag(find.byType(Scrollable).first, const Offset(0, -200));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delete account'));
      await settle(tester);
      expect(find.textContaining('grace period'), findsOneWidget);
    });
  });

  group('Profile tab', () {
    testWidgets('shows real data and pull-to-refresh reloads /me', (
      tester,
    ) async {
      phoneSize(tester);
      final h = await TestHarness.create(
        preferences: seen,
        tokens: seededTokens,
      );
      var calls = 0;
      h.http
        ..onJson('GET', '/me', 200, meJson())
        ..on('GET', '/users/ada', (_) {
          calls++;
          return FakeResponse.json(
            200,
            profileJson(
              displayName: calls > 1 ? 'Ada Updated' : 'Ada Lovelace',
            ),
          );
        });
      for (final kind in ['for-you', 'following', 'latest']) {
        h.http.onJson('GET', '/feed/$kind', 200, {
          'items': <Object?>[],
          'nextCursor': null,
        });
      }
      await tester.pumpWidget(
        ProviderScope(
          retry: (_, _) => null,
          overrides: h.overrides,
          child: const NovaApp(),
        ),
      );
      await settle(tester);
      await tester.tap(find.text('Profile'));
      await settle(tester);
      expect(find.text('Ada Lovelace'), findsOneWidget);
      expect(find.text('@ada'), findsOneWidget);
      expect(find.text('1.2K'), findsOneWidget);

      await tester.fling(
        find
            .descendant(
              of: find.byType(RefreshIndicator),
              matching: find.byType(Scrollable),
            )
            .first,
        const Offset(0, 400),
        1000,
      );
      await settle(tester);
      await tester.pump(const Duration(seconds: 1));
      expect(find.text('Ada Updated'), findsOneWidget);
    });

    testWidgets('editing sends only the changed fields', (tester) async {
      final h = await openSettings(tester);
      h.http.onJson('PATCH', '/me/profile', 200, meJson());
      await tester.tap(find.text('Edit profile'));
      await settle(tester);

      await tester.enterText(
        find.widgetWithText(TextFormField, 'Analytical engines.'),
        'Difference engines.',
      );
      await tester.ensureVisible(find.text('Save'));
      await settle(tester);
      await tester.tap(find.text('Save'));
      await settle(tester);

      expect(h.http.requestsTo('PATCH', '/me/profile').single.data, {
        'bio': 'Difference engines.',
      });
    });
  });

  group('Onboarding', () {
    testWidgets('three pages, then Get started, shown once', (tester) async {
      phoneSize(tester);
      final h = await TestHarness.create();
      await tester.pumpWidget(
        ProviderScope(
          retry: (_, _) => null,
          overrides: h.overrides,
          child: const NovaApp(),
        ),
      );
      await settle(tester);
      expect(find.text('Short videos worth your time'), findsOneWidget);

      await tester.tap(find.text('Next'));
      await settle(tester);
      await tester.tap(find.text('Next'));
      await settle(tester);
      expect(find.text('Next'), findsNothing);
      await tester.tap(find.text('Get started'));
      await settle(tester);

      expect(h.prefs.getBool('nova.pref.onboardingSeen'), isTrue);
      expect(find.text('Welcome back'), findsOneWidget);
    });

    testWidgets('can be skipped', (tester) async {
      phoneSize(tester);
      final h = await TestHarness.create();
      await tester.pumpWidget(
        ProviderScope(
          retry: (_, _) => null,
          overrides: h.overrides,
          child: const NovaApp(),
        ),
      );
      await settle(tester);
      await tester.tap(find.text('Skip'));
      await settle(tester);

      expect(h.prefs.getBool('nova.pref.onboardingSeen'), isTrue);
      expect(find.text('Welcome back'), findsOneWidget);
    });
  });
}
