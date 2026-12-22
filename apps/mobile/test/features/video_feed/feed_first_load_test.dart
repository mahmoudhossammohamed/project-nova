import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/features/video_feed/presentation/widgets/feed_first_load.dart';
import 'package:nova_app/shared/video/video_repository.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

void main() {
  test('refreshing an empty feed is not a first load', () {
    expect(isFeedFirstLoad(const PagedState()), isTrue);
    expect(
      isFeedFirstLoad(
        const PagedState(hasLoaded: true, phase: PagedPhase.refreshing),
      ),
      isFalse,
    );
  });

  testWidgets('covers the feed with a video skeleton until the first page', (
    tester,
  ) async {
    final h = await TestHarness.create(tokens: seededTokens);
    signedInRoutes(h);
    final page = Completer<FakeResponse>();
    h.http.on('GET', '/feed/for-you', (_) => page.future);
    await tester.pumpWidget(
      h.app(
        child: const Scaffold(
          body: Stack(
            fit: StackFit.expand,
            children: [FeedFirstLoad(source: FeedKind.forYou)],
          ),
        ),
      ),
    );
    await tester.pump();
    expect(find.byType(NovaFeedSkeleton), findsOneWidget);

    page.complete(
      FakeResponse.json(200, {'items': <Object?>[], 'nextCursor': null}),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.byType(NovaFeedSkeleton), findsNothing);
  });
}
