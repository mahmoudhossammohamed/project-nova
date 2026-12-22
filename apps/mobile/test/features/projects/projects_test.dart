import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/features/projects/presentation/projects_providers.dart';
import 'package:nova_app/features/projects/presentation/screens/project_form_screen.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/harness.dart';

Map<String, Object?> project({bool liked = false, int likes = 2}) => {
  'id': 'p1',
  'owner': {'id': 'u1', 'username': 'ada', 'displayName': 'Ada'},
  'name': 'Engine',
  'likesCount': likes,
  'viewer': {'liked': liked},
};

void main() {
  test('like is optimistic and adopts the server count', () async {
    final h = await TestHarness.create();
    h.http
      ..onJson('GET', '/projects/p1', 200, project())
      ..onJson('POST', '/projects/p1/like', 200, {
        'liked': true,
        'likesCount': 7,
      });
    final c = h.container();
    c.listen(projectDetailProvider('p1'), (_, _) {});
    await c.read(projectDetailProvider('p1').future);
    final future = c.read(projectDetailProvider('p1').notifier).toggleLike();
    expect(c.read(projectDetailProvider('p1')).value?.likesCount, 3);
    await future;
    final done = c.read(projectDetailProvider('p1')).value!;
    expect((done.likesCount, done.viewer.liked), (7, true));
  });

  test('a failed like rolls back', () async {
    final h = await TestHarness.create();
    h.http
      ..onJson('GET', '/projects/p1', 200, project())
      ..on(
        'POST',
        '/projects/p1/like',
        (_) => FakeResponse.apiError(500, 'INTERNAL'),
      );
    final c = h.container();
    c.listen(projectDetailProvider('p1'), (_, _) {});
    await c.read(projectDetailProvider('p1').future);
    await expectLater(
      c.read(projectDetailProvider('p1').notifier).toggleLike(),
      throwsA(isA<AppFailure>()),
    );
    final value = c.read(projectDetailProvider('p1')).value!;
    expect((value.likesCount, value.viewer.liked), (2, false));
  });

  group('ProjectForm validation', () {
    Future<TestHarness> open(WidgetTester tester) async {
      tester.view.physicalSize = const Size(400, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final h = await TestHarness.create();
      await tester.pumpWidget(h.app(child: const ProjectFormScreen()));
      await tester.pumpAndSettle();
      return h;
    }

    testWidgets('name is required and nothing is sent when empty', (
      tester,
    ) async {
      final h = await open(tester);
      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
      expect(find.text('This field is required.'), findsOneWidget);
      expect(h.http.requestsTo('POST', '/projects'), isEmpty);
    });

    testWidgets('an http (non-https) URL is rejected', (tester) async {
      final h = await open(tester);
      await tester.enterText(find.byType(TextFormField).first, 'Engine');
      await tester.enterText(
        find.byType(TextFormField).at(2),
        'http://example.com',
      );
      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
      expect(h.http.requestsTo('POST', '/projects'), isEmpty);
    });
  });
}
