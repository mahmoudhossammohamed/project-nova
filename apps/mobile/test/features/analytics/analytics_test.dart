import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/features/analytics/data/analytics_repository.dart';
import 'package:nova_app/features/analytics/presentation/screens/analytics_screen.dart';

import '../../support/harness.dart';

void main() {
  test('video rows parse both flat and nested shapes', () {
    final nested = VideoAnalytics.fromJson({
      'video': {
        'id': 'v1',
        'caption': 'Hi',
        'playback': {'thumbnailUrl': 'https://x/t.jpg'},
      },
      'stats': {'views': 10, 'likes': 2},
    });
    expect(
      (nested.id, nested.title, nested.views, nested.likes),
      ('v1', 'Hi', 10, 2),
    );
    final flat = VideoAnalytics.fromJson({'id': 'v2', 'viewsCount': 4});
    expect((flat.id, flat.views), ('v2', 4));
  });

  test('chart painter repaints only when its inputs change and survives '
      'empty data', () {
    SeriesChartPainter p({List<double> v = const [], bool rtl = false}) =>
        SeriesChartPainter(
          values: v,
          lineColor: Colors.red,
          gridColor: Colors.grey,
          rtl: rtl,
        );
    final recorder = PictureRecorder();
    final canvas = Canvas(recorder);
    p().paint(canvas, const Size(100, 50));
    p(v: [1]).paint(canvas, const Size(100, 50));
    p(v: [1, 5, 2], rtl: true).paint(canvas, const Size(100, 50));
    expect(p(v: [1]).shouldRepaint(p(v: [1, 2])), isTrue);
    expect(p(v: [1]).shouldRepaint(p(v: [1], rtl: true)), isTrue);
  });

  testWidgets('no videos yet offers to create one', (tester) async {
    final h = await TestHarness.create();
    h.http
      ..onJson('GET', '/analytics/me/overview', 200, {
        'totals': <String, Object?>{},
        'series': <Object?>[],
      })
      ..onJson('GET', '/analytics/me/videos', 200, {'items': <Object?>[]});
    tester.view.physicalSize = const Size(400, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(h.app(child: const AnalyticsScreen()));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(NovaButton, 'Create a video'), findsOneWidget);
  });

  testWidgets('screen shows totals and per-video rows; range chip reloads', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(400, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final h = await TestHarness.create();
    h.http
      ..onJson('GET', '/analytics/me/overview', 200, {
        'totals': {'views': 1234},
        'series': [
          {'date': '2025-01-01', 'views': 3, 'likes': 1},
          {'date': '2025-01-02', 'views': 5, 'likes': 2},
        ],
      })
      ..onJson('GET', '/analytics/me/videos', 200, {
        'items': [
          {'id': 'v1', 'caption': 'My clip', 'views': 9},
        ],
      });
    await tester.pumpWidget(h.app(child: const AnalyticsScreen()));
    await tester.pumpAndSettle();
    expect(find.text('My clip'), findsOneWidget);

    await tester.tap(find.text('90 days'));
    await tester.pumpAndSettle();
    final ranges = h.http
        .requestsTo('GET', '/analytics/me/overview')
        .map((r) => r.queryParameters['range']);
    expect(ranges, containsAllInOrder(['28d', '90d']));
  });
}
