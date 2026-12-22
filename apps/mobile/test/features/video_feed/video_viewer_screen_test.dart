import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/features/video_feed/presentation/screens/video_viewer_screen.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

void main() {
  testWidgets('the back button stays visible on the light error state', (
    tester,
  ) async {
    final h = await TestHarness.create(tokens: seededTokens);
    signedInRoutes(h);
    h.http.on(
      'GET',
      '/videos/gone',
      (_) => FakeResponse.apiError(404, 'NOT_FOUND'),
    );
    await tester.pumpWidget(
      h.app(child: const VideoViewerScreen(videoId: 'gone')),
    );
    await tester.pumpAndSettle();
    expect(find.byType(ErrorState), findsOneWidget);
    final arrow = tester.widget<Icon>(find.byIcon(Icons.arrow_back_rounded));
    final theme = Theme.of(tester.element(find.byType(ErrorState)));
    expect(arrow.color, theme.colorScheme.onSurface);
  });
}
