import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/features/search/presentation/screens/search_screen.dart';
import 'package:nova_app/features/search/presentation/search_providers.dart';

import '../../support/fixtures.dart';
import '../../support/harness.dart';

void main() {
  Future<TestHarness> open(
    WidgetTester tester, {
    Locale locale = const Locale('en'),
    Brightness brightness = Brightness.light,
  }) async {
    tester.view.physicalSize = const Size(400, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final h = await TestHarness.create(tokens: seededTokens);
    signedInRoutes(h);
    h.http
      ..onJson('GET', '/search/trending', 200, {
        'queries': ['flutter tips'],
        'hashtags': <Object?>[],
      })
      ..onJson('GET', '/search/history', 200, {
        'items': [
          {'id': 'h1', 'query': 'dart'},
        ],
      })
      ..onJson('GET', '/search/suggestions', 200, {
        'queries': ['dartboard'],
        'users': <Object?>[],
        'hashtags': <Object?>[],
      });
    await tester.pumpWidget(
      h.app(
        child: const SearchScreen(),
        locale: locale,
        brightness: brightness,
        extraOverrides: [
          searchDebounceProvider.overrideWithValue(
            const Duration(milliseconds: 10),
          ),
        ],
      ),
    );
    await tester.pumpAndSettle();
    return h;
  }

  testWidgets('empty query shows history and trending searches', (
    tester,
  ) async {
    await open(tester);
    expect(find.text('Recent searches'), findsOneWidget);
    expect(find.text('dart'), findsOneWidget);
    expect(find.text('Trending searches'), findsOneWidget);
    expect(find.text('flutter tips'), findsOneWidget);
  });

  testWidgets('typing shows live suggestions after the debounce', (
    tester,
  ) async {
    final h = await open(tester);
    await tester.enterText(find.byType(TextField).first, 'dar');
    await tester.pump(const Duration(milliseconds: 50));
    await tester.pumpAndSettle();
    expect(h.http.requestsTo('GET', '/search/suggestions'), hasLength(1));
    expect(find.text('dartboard'), findsOneWidget);
  });

  testWidgets('deleting a history entry calls the API', (tester) async {
    final h = await open(tester);
    h.http.onJson('DELETE', '/search/history/h1', 204);
    await tester.tap(find.byTooltip('Remove dart from history'));
    await tester.pumpAndSettle();
    expect(h.http.requestsTo('DELETE', '/search/history/h1'), hasLength(1));
    expect(find.text('dart'), findsNothing);
  });

  testWidgets('renders in Arabic dark mode without errors', (tester) async {
    await open(tester, locale: const Locale('ar'), brightness: Brightness.dark);
    expect(find.byType(SearchScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
