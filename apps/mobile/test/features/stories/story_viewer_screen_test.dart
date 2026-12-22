import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/features/stories/presentation/screens/story_viewer_screen.dart';

import '../../support/fixtures.dart';
import '../../support/harness.dart';

void main() {
  testWidgets('progress ticks redraw only the progress bars', (tester) async {
    final h = await TestHarness.create(tokens: seededTokens);
    signedInRoutes(h);
    const user = {'id': 'u2', 'username': 'grace', 'displayName': 'Grace'};
    // The signed-in user is still loading, so the viewer asks for the user's
    // stories directly.
    h.http
      ..onJson('GET', '/users/u2/stories', 200, [
        {
          'id': 's1',
          'author': user,
          'mediaUrl': 'https://cdn.test/s1.jpg',
          'createdAt': '2025-01-01T00:00:00.000Z',
        },
      ])
      ..onJson('POST', '/stories/s1/view', 200, <String, Object?>{});
    await tester.pumpWidget(
      h.app(child: const StoryViewerScreen(userId: 'u2')),
    );
    final bar = find.byType(LinearProgressIndicator);
    for (var i = 0; i < 40 && bar.evaluate().isEmpty; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    // Let the signed-in user load, which redraws the screen once.
    for (var i = 0; i < 4; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    Widget avatar() => tester.widget(find.byType(NovaAvatar));
    double progress() => tester.widget<LinearProgressIndicator>(bar).value!;
    final before = progress();
    final drawn = avatar();

    await tester.pump(const Duration(milliseconds: 500));
    expect(progress(), greaterThan(before));
    expect(identical(avatar(), drawn), isTrue);
    await tester.pumpWidget(const SizedBox.shrink()); // stops the story timer
  });
}
