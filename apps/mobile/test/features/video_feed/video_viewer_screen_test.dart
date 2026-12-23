import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/features/video_feed/presentation/screens/video_viewer_screen.dart';
import 'package:nova_app/features/video_feed/presentation/widgets/feed_item.dart';
import 'package:nova_app/shared/video/player_providers.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fake_player.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

void main() {
  testWidgets('closes cleanly before any view is reported', (tester) async {
    final h = await TestHarness.create(tokens: seededTokens);
    signedInRoutes(h);
    h.http.onJson('GET', '/videos/v1', 200, {
      'id': 'v1',
      'author': {'id': 'u2', 'username': 'grace', 'displayName': 'Grace'},
      'playback': {'mp4Url': 'https://cdn.test/v1.mp4'},
      'viewer': <String, Object?>{},
      'isPublished': true,
    });
    await tester.pumpWidget(
      h.app(
        child: Builder(
          builder: (context) => TextButton(
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => const VideoViewerScreen(videoId: 'v1'),
              ),
            ),
            child: const Text('watch'),
          ),
        ),
        extraOverrides: [
          playerHandleFactoryProvider.overrideWithValue(FakeHandle.new),
        ],
      ),
    );
    await tester.tap(find.text('watch'));
    await tester.pumpAndSettle();
    expect(find.byType(FeedItem), findsOneWidget);

    Navigator.of(tester.element(find.byType(VideoViewerScreen))).pop();
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.byType(VideoViewerScreen), findsNothing);
    expect(h.http.requestsTo('POST', '/videos/v1/views'), isEmpty);
  });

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
