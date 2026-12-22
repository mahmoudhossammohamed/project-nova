import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/features/profile/presentation/screens/profile_screen.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

Map<String, Object?> other({
  bool isPrivate = false,
  bool canView = true,
  Map<String, Object?> viewer = const {},
}) => {
  'id': 'user-2',
  'username': 'grace',
  'displayName': 'Grace Hopper',
  'isPrivate': isPrivate,
  'canViewContent': canView,
  'bio': 'Compilers.',
  'followersCount': 10,
  'viewer': viewer,
};

Future<TestHarness> open(
  WidgetTester tester, {
  String? username,
  Map<String, Object?>? profile,
  Locale locale = const Locale('en'),
  Brightness brightness = Brightness.light,
}) async {
  tester.view.physicalSize = const Size(400, 900);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final h = await TestHarness.create(tokens: seededTokens);
  signedInRoutes(h);
  if (profile != null) h.http.onJson('GET', '/users/grace', 200, profile);
  for (final id in ['user-1', 'user-2']) {
    for (final kind in ['videos', 'projects']) {
      h.http.onJson('GET', '/users/$id/$kind', 200, {
        'items': <Object?>[],
        'nextCursor': null,
      });
    }
  }
  await tester.pumpWidget(
    h.app(
      child: ProfileScreen(username: username),
      locale: locale,
      brightness: brightness,
    ),
  );
  await tester.pumpAndSettle();
  return h;
}

void main() {
  testWidgets('loads with a skeleton shaped like the profile, not a spinner', (
    tester,
  ) async {
    final h = await TestHarness.create(tokens: seededTokens);
    signedInRoutes(h);
    final page = Completer<FakeResponse>();
    h.http.on('GET', '/users/grace', (_) => page.future);
    await tester.pumpWidget(
      h.app(child: const ProfileScreen(username: 'grace')),
    );
    await tester.pump();
    expect(find.byType(NovaProfileSkeleton), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsNothing);

    page.complete(FakeResponse.json(200, other(canView: false)));
    await tester.pumpAndSettle();
    expect(find.byType(NovaProfileSkeleton), findsNothing);
    expect(find.text('Grace Hopper'), findsOneWidget);
  });

  testWidgets('own profile shows edit, settings and all four tabs', (
    tester,
  ) async {
    await open(tester);
    expect(find.text('Ada Lovelace'), findsOneWidget);
    expect(find.text('Edit profile'), findsOneWidget);
    expect(find.byTooltip('Settings'), findsOneWidget);
    for (final tab in ['Videos', 'Projects', 'Portfolio', 'About']) {
      expect(find.text(tab), findsWidgets);
    }
  });

  testWidgets('following gives a light haptic', (tester) async {
    final haptics = recordHaptics(tester);
    final h = await open(tester, username: 'grace', profile: other());
    h.http.onJson('POST', '/users/user-2/follow', 200, {'status': 'FOLLOWING'});
    await tester.tap(find.text('Follow').first);
    await tester.pumpAndSettle();
    expect(haptics, ['HapticFeedbackType.lightImpact']);
  });

  testWidgets('public profile offers follow and flips it optimistically', (
    tester,
  ) async {
    final h = await open(tester, username: 'grace', profile: other());
    h.http.onJson('POST', '/users/user-2/follow', 200, {'status': 'FOLLOWING'});
    expect(find.text('Edit profile'), findsNothing);
    await tester.tap(find.text('Follow').first);
    await tester.pumpAndSettle();
    expect(h.http.requestsTo('POST', '/users/user-2/follow'), hasLength(1));
    expect(find.text('Follow'), findsNothing);
  });

  testWidgets('a failed follow shows the button again', (tester) async {
    final h = await open(tester, username: 'grace', profile: other());
    h.http.on(
      'POST',
      '/users/user-2/follow',
      (_) => FakeResponse.apiError(500, 'INTERNAL'),
    );
    await tester.tap(find.text('Follow').first);
    await tester.pumpAndSettle();
    expect(find.text('Follow'), findsWidgets);
  });

  testWidgets('private account is locked for non-followers', (tester) async {
    await open(
      tester,
      username: 'grace',
      profile: other(isPrivate: true, canView: false),
    );
    expect(find.text('This account is private'), findsOneWidget);
    expect(find.text('Portfolio'), findsNothing);
  });

  testWidgets('blocked account shows the blocked state', (tester) async {
    await open(
      tester,
      username: 'grace',
      profile: other(viewer: {'isBlocked': true}),
    );
    expect(find.text('You blocked this account'), findsOneWidget);
  });

  testWidgets('renders in Arabic RTL and dark mode', (tester) async {
    await open(tester, locale: const Locale('ar'), brightness: Brightness.dark);
    expect(find.text('Ada Lovelace'), findsOneWidget);
    expect(
      Directionality.of(tester.element(find.text('Ada Lovelace'))),
      TextDirection.rtl,
    );
  });
}
