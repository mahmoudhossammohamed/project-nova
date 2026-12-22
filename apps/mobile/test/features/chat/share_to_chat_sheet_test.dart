import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/features/chat/presentation/share/share_to_chat_sheet.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

void main() {
  testWidgets('a failed search retries; no results can be cleared', (
    tester,
  ) async {
    final h = await TestHarness.create(tokens: seededTokens);
    signedInRoutes(h);
    h.http.onSequence('GET', '/search', [
      (_) => FakeResponse.apiError(500, 'INTERNAL'),
      (_) => FakeResponse.json(200, {'items': <Object?>[]}),
    ]);
    await tester.pumpWidget(
      h.app(
        child: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () =>
                  showShareToChatSheet(context, const ShareVideo('v1')),
              child: const Text('share'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('share'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'zz');
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(NovaButton, 'Try again'));
    await tester.pumpAndSettle();
    expect(find.text('No people found'), findsOneWidget);

    await tester.tap(find.widgetWithText(NovaButton, 'Clear search'));
    await tester.pumpAndSettle();
    expect(find.text('No people found'), findsNothing);
    expect(find.widgetWithText(TextField, 'zz'), findsNothing);
  });
}
