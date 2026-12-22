import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/app/router/app_shell.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/l10n/locale_controller.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/features/inbox/inbox_providers.dart';

import '../support/harness.dart';

/// A tab body that remembers what the user did (text + scroll position).
class _TabBody extends StatelessWidget {
  const _TabBody(this.name, {this.onOpenDetails});

  final String name;
  final VoidCallback? onOpenDetails;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Column(
      children: [
        Text('tab-$name'),
        TextField(key: ValueKey('field-$name')),
        if (onOpenDetails != null)
          TextButton(onPressed: onOpenDetails, child: const Text('details')),
        Expanded(
          child: ListView(
            key: ValueKey('list-$name'),
            children: [
              for (var i = 0; i < 60; i++)
                SizedBox(height: 56, child: Text('$name item $i')),
            ],
          ),
        ),
      ],
    ),
  );
}

GoRouter _router() => GoRouter(
  initialLocation: '/home',
  routes: [
    GoRoute(
      path: '/create',
      pageBuilder: (context, state) => const MaterialPage<void>(
        fullscreenDialog: true,
        child: Scaffold(body: Text('create-screen')),
      ),
    ),
    StatefulShellRoute.indexedStack(
      builder: (context, state, shell) => AppShell(navigationShell: shell),
      branches: [
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/home',
              builder: (context, state) => _TabBody(
                'home',
                onOpenDetails: () => context.push('/home/details'),
              ),
              routes: [
                GoRoute(
                  path: 'details',
                  builder: (context, state) => const Text('home-details'),
                ),
              ],
            ),
          ],
        ),
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/discover',
              builder: (context, state) => const _TabBody('discover'),
            ),
          ],
        ),
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/inbox',
              builder: (context, state) => const _TabBody('inbox'),
            ),
          ],
        ),
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/profile',
              builder: (context, state) => const _TabBody('profile'),
            ),
          ],
        ),
      ],
    ),
  ],
);

void main() {
  /// go_router resolves navigation asynchronously: pump several frames.
  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<GoRouter> pumpShell(
    WidgetTester tester, {
    int unread = 0,
    Locale locale = const Locale('en'),
  }) async {
    final h = await TestHarness.create(withDefaultRoutes: false);
    final router = _router();
    addTearDown(router.dispose);
    tester.view.physicalSize = const Size(400, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        retry: (_, _) => null,
        overrides: [
          ...h.overrides,
          unreadInboxCountProvider.overrideWithValue(unread),
        ],
        child: MaterialApp.router(
          routerConfig: router,
          locale: locale,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: supportedLocales,
          theme: AppTheme.light(locale.languageCode),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));
    return router;
  }

  Future<void> selectTab(WidgetTester tester, String label) async {
    await tester.tap(find.bySemanticsLabel(RegExp('^$label')).first);
    await settle(tester);
  }

  test('bar destinations map to branches (Create is not a branch)', () {
    expect(ShellBranches.indexOf(NovaDestination.home), 0);
    expect(ShellBranches.indexOf(NovaDestination.discover), 1);
    expect(ShellBranches.indexOf(NovaDestination.create), isNull);
    expect(ShellBranches.indexOf(NovaDestination.inbox), 2);
    expect(ShellBranches.indexOf(NovaDestination.profile), 3);
    for (final branch in [0, 1, 2, 3]) {
      final destination = ShellBranches.destinationAt(branch);
      expect(ShellBranches.indexOf(destination), branch);
    }
  });

  testWidgets('tabs keep their typed text and scroll position', (tester) async {
    await pumpShell(tester);

    await tester.enterText(find.byKey(const ValueKey('field-home')), 'draft');
    await tester.drag(
      find.byKey(const ValueKey('list-home')),
      const Offset(0, -500),
    );
    await tester.pump();
    final offset = tester
        .state<ScrollableState>(
          find.descendant(
            of: find.byKey(const ValueKey('list-home')),
            matching: find.byType(Scrollable),
          ),
        )
        .position
        .pixels;
    expect(offset, greaterThan(300));

    await selectTab(tester, 'Discover');
    expect(find.text('tab-discover'), findsOneWidget);
    expect(find.text('tab-home'), findsNothing, reason: 'offstage');

    await selectTab(tester, 'Home');
    expect(find.text('draft'), findsOneWidget);
    final restored = tester
        .state<ScrollableState>(
          find.descendant(
            of: find.byKey(const ValueKey('list-home')),
            matching: find.byType(Scrollable),
          ),
        )
        .position
        .pixels;
    expect(restored, offset);
  });

  testWidgets('a tab keeps its own navigation stack', (tester) async {
    await pumpShell(tester);

    await tester.tap(find.text('details'));
    await settle(tester);
    expect(find.text('home-details'), findsOneWidget);

    await selectTab(tester, 'Profile');
    await selectTab(tester, 'Home');
    expect(find.text('home-details'), findsOneWidget);
  });

  testWidgets('re-selecting the active tab returns to its root', (
    tester,
  ) async {
    await pumpShell(tester);
    await tester.tap(find.text('details'));
    await settle(tester);
    expect(find.text('home-details'), findsOneWidget);

    await selectTab(tester, 'Home');
    expect(find.text('home-details'), findsNothing);
    expect(find.text('tab-home'), findsOneWidget);
  });

  testWidgets('Create is a modal route; closing keeps the previous tab', (
    tester,
  ) async {
    final router = await pumpShell(tester);
    await selectTab(tester, 'Inbox');
    await tester.enterText(find.byKey(const ValueKey('field-inbox')), 'keep');

    await selectTab(tester, 'Create');
    expect(find.text('create-screen'), findsOneWidget);

    router.pop();
    await settle(tester);
    expect(find.text('tab-inbox'), findsOneWidget);
    expect(find.text('keep'), findsOneWidget);
  });

  testWidgets('back from a tab returns to Home, then exits', (tester) async {
    await pumpShell(tester);
    await selectTab(tester, 'Profile');

    expect(await tester.binding.handlePopRoute(), isTrue);
    await settle(tester);
    expect(find.text('tab-home'), findsOneWidget);
    expect(await tester.binding.handlePopRoute(), isFalse);
  });

  testWidgets('Inbox shows and announces its unread badge', (tester) async {
    final handle = tester.ensureSemantics();
    await pumpShell(tester, unread: 3);
    expect(find.text('3'), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp(r'Inbox, 3 unread')), findsOneWidget);
    handle.dispose();
  });
}
