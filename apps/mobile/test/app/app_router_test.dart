import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/app/nova_app.dart';
import 'package:nova_app/app/router/app_router.dart';
import 'package:nova_app/core/network/network_providers.dart';

import '../support/fake_http_adapter.dart';
import '../support/fixtures.dart';
import '../support/harness.dart';

/// Whole-app navigation tests: real router, real screens, fake transport.
void main() {
  const seen = {'nova.pref.onboardingSeen': true};

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  /// Delivers [url] like the OS does for a deep link (platform channel).
  Future<void> openLink(WidgetTester tester, String url) async {
    final message = const JSONMethodCodec().encodeMethodCall(
      MethodCall('pushRouteInformation', {'location': url}),
    );
    await tester.binding.defaultBinaryMessenger.handlePlatformMessage(
      'flutter/navigation',
      message,
      (_) {},
    );
  }

  Future<ProviderContainer> pumpApp(
    WidgetTester tester,
    TestHarness h, {
    Size size = const Size(400, 800),
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        retry: (_, _) => null,
        overrides: h.overrides,
        child: const NovaApp(),
      ),
    );
    await settle(tester);
    return ProviderScope.containerOf(tester.element(find.byType(NovaApp)));
  }

  GoRouter routerOf(ProviderContainer c) => c.read(routerProvider);

  /// Current location; unlike `routeInformationProvider`/`uri` this also
  /// sees pages added with `push` (settings, Create).
  String location(ProviderContainer c) {
    final configuration = routerOf(c).routerDelegate.currentConfiguration;
    final top = configuration.matches.last;
    return top is ImperativeRouteMatch
        ? top.matchedLocation
        : configuration.uri.toString();
  }

  testWidgets('first launch: onboarding, then (skipped) login', (tester) async {
    final h = await TestHarness.create();
    await pumpApp(tester, h);

    expect(find.text('Short videos worth your time'), findsOneWidget);

    await tester.tap(find.text('Skip'));
    await settle(tester);
    expect(find.text('Welcome back'), findsOneWidget);
    expect(h.prefs.getBool('nova.pref.onboardingSeen'), isTrue);
  });

  testWidgets('returning signed-out user lands on login', (tester) async {
    final h = await TestHarness.create(preferences: seen);
    final c = await pumpApp(tester, h);

    expect(find.text('Welcome back'), findsOneWidget);
    expect(location(c), startsWith('/login'));
  });

  testWidgets('a stored session opens the tabbed app on Home', (tester) async {
    final h = await TestHarness.create(preferences: seen, tokens: seededTokens);
    signedInRoutes(h);
    final c = await pumpApp(tester, h);

    expect(location(c), '/home');
    expect(find.text('No videos yet'), findsOneWidget);
    for (final label in ['Home', 'Discover', 'Create', 'Inbox', 'Profile']) {
      expect(find.bySemanticsLabel(RegExp('^$label')), findsWidgets);
    }
  });

  testWidgets('the splash offers a retry when the server is unreachable', (
    tester,
  ) async {
    final h = await TestHarness.create(preferences: seen, tokens: seededTokens);
    h.http.on('GET', '/me', (_) => FakeResponse.offline());
    final c = await pumpApp(tester, h);
    expect(find.text('Can’t reach the server'), findsOneWidget);
    expect(location(c), startsWith('/splash'));

    signedInRoutes(h);
    await tester.tap(find.text('Try again'));
    await settle(tester);
    expect(location(c), '/home');
  });

  testWidgets('tabs switch and the profile shows the real /me data', (
    tester,
  ) async {
    final h = await TestHarness.create(preferences: seen, tokens: seededTokens);
    signedInRoutes(h);
    final c = await pumpApp(tester, h);

    await tester.tap(find.text('Discover'));
    await settle(tester);
    expect(location(c), '/discover');
    expect(find.text('Discover is coming soon'), findsOneWidget);

    await tester.tap(find.text('Inbox'));
    await settle(tester);
    expect(location(c), '/inbox');

    await tester.tap(find.text('Profile'));
    await settle(tester);
    expect(location(c), '/profile');
    expect(find.text('Ada Lovelace'), findsOneWidget);
    expect(find.text('@ada'), findsOneWidget);
    expect(find.text('1.2K'), findsOneWidget);
  });

  testWidgets('Create opens full screen and closing returns to the tab', (
    tester,
  ) async {
    final h = await TestHarness.create(preferences: seen, tokens: seededTokens);
    signedInRoutes(h);
    final c = await pumpApp(tester, h);

    await tester.tap(find.text('Discover'));
    await settle(tester);
    await tester.tap(find.bySemanticsLabel(RegExp('^Create')).first);
    await settle(tester);

    expect(location(c), '/create');
    expect(find.text('Share a video'), findsOneWidget);
    expect(find.text('Home'), findsNothing, reason: 'no bottom bar on Create');

    await tester.tap(
      find.byType(CloseButton).evaluate().isNotEmpty
          ? find.byType(CloseButton)
          : find.byIcon(Icons.close_rounded),
    );
    await settle(tester);
    expect(location(c), '/discover');
    expect(find.text('Discover is coming soon'), findsOneWidget);
  });

  testWidgets('Android back: other tabs go Home first, then leave the app', (
    tester,
  ) async {
    final h = await TestHarness.create(preferences: seen, tokens: seededTokens);
    signedInRoutes(h);
    final c = await pumpApp(tester, h);

    await tester.tap(find.text('Profile'));
    await settle(tester);
    expect(location(c), '/profile');

    expect(await tester.binding.handlePopRoute(), isTrue);
    await settle(tester);
    expect(location(c), '/home');

    // Nothing left to pop: the platform would now close the app.
    expect(await tester.binding.handlePopRoute(), isFalse);
  });

  testWidgets('settings opens above the tabs and back returns to them', (
    tester,
  ) async {
    final h = await TestHarness.create(preferences: seen, tokens: seededTokens);
    signedInRoutes(h);
    final c = await pumpApp(tester, h);

    await tester.tap(find.text('Profile'));
    await settle(tester);
    await tester.tap(find.byTooltip('Settings'));
    await settle(tester);
    expect(location(c), '/settings');
    expect(find.text('Appearance'), findsWidgets);

    expect(await tester.binding.handlePopRoute(), isTrue);
    await settle(tester);
    expect(location(c), '/profile');
  });

  testWidgets('custom-scheme deep links open the in-app target', (
    tester,
  ) async {
    final h = await TestHarness.create(preferences: seen, tokens: seededTokens);
    signedInRoutes(h);
    final c = await pumpApp(tester, h);

    await openLink(tester, 'nova://u/ada');
    await settle(tester);
    expect(location(c), '/u/ada');
    expect(find.textContaining('@ada'), findsWidgets);

    await openLink(tester, 'nova://nonsense/1/2/3');
    await settle(tester);
    expect(location(c), '/not-found');
  });

  testWidgets('a signed-out deep link survives login', (tester) async {
    final h = await TestHarness.create(preferences: seen);
    h.http.onJson('POST', '/auth/login', 200, authResponseJson());
    final c = await pumpApp(tester, h);

    await openLink(tester, 'https://nova.example/v/abc');
    await settle(tester);
    expect(location(c), startsWith('/login'));
    expect(location(c), contains('from=%2Fv%2Fabc'));

    await tester.enterText(find.byType(TextFormField).first, 'ada');
    await tester.enterText(find.byType(TextFormField).last, 'secret-pass-1');
    await tester.tap(find.text('Sign in'));
    await settle(tester);
    expect(location(c), '/v/abc');
  });

  testWidgets('reset-password deep link carries its token', (tester) async {
    final h = await TestHarness.create(preferences: seen);
    final c = await pumpApp(tester, h);

    await openLink(tester, 'nova://reset-password?token=t0k');
    await settle(tester);
    expect(location(c), '/reset-password?token=t0k');
    expect(find.text('Welcome back'), findsNothing);
  });

  testWidgets('unknown routes show the 404 screen', (tester) async {
    final h = await TestHarness.create(preferences: seen, tokens: seededTokens);
    signedInRoutes(h);
    final c = await pumpApp(tester, h);

    routerOf(c).go('/definitely/not/a/route');
    await settle(tester);
    expect(find.text('Page not found'), findsOneWidget);
  });

  testWidgets('session expiry sends the user to login with a notice', (
    tester,
  ) async {
    final h = await TestHarness.create(preferences: seen, tokens: seededTokens);
    signedInRoutes(h);
    final c = await pumpApp(tester, h);
    expect(location(c), '/home');

    await c.read(tokenManagerProvider).expireSession();
    await settle(tester);

    expect(location(c), startsWith('/login'));
    expect(
      find.text('Your session expired. Please sign in again.'),
      findsOneWidget,
    );
    expect(await h.tokenStore.read(), isNull);
  });

  testWidgets('a suspended account is confined to the status screen', (
    tester,
  ) async {
    final h = await TestHarness.create(preferences: seen, tokens: seededTokens);
    h.http.on(
      'GET',
      '/me',
      (_) => FakeResponse.json(200, meJson(status: 'SUSPENDED')),
    );
    final c = await pumpApp(tester, h);
    expect(location(c), '/account-restricted');

    routerOf(c).go('/home');
    await settle(tester);
    expect(location(c), '/account-restricted');
  });

  testWidgets('Arabic locale lays the shell out right-to-left', (tester) async {
    final h = await TestHarness.create(
      preferences: {...seen, 'nova.pref.locale': 'ar'},
      tokens: seededTokens,
    );
    signedInRoutes(h, me: meJson(settings: {'language': 'ar'}));
    await pumpApp(tester, h);

    final home = find.bySemanticsLabel(RegExp('^الرئيسية'));
    final profile = find.bySemanticsLabel(RegExp('^الملف'));
    expect(home, findsWidgets);
    expect(
      tester.getCenter(home.first).dx,
      greaterThan(tester.getCenter(profile.first).dx),
      reason: 'Home is on the right in RTL',
    );
    expect(
      Directionality.of(tester.element(find.byType(Scaffold).first)),
      TextDirection.rtl,
    );
  });

  testWidgets('server language wins on login and is persisted locally', (
    tester,
  ) async {
    final h = await TestHarness.create(
      preferences: {...seen, 'nova.pref.locale': 'en'},
      tokens: seededTokens,
    );
    signedInRoutes(h, me: meJson(settings: {'language': 'ar'}));
    await pumpApp(tester, h);
    await settle(tester);

    expect(h.prefs.getString('nova.pref.locale'), 'ar');
    expect(find.bySemanticsLabel(RegExp('^الرئيسية')), findsWidgets);
  });
}
