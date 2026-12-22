import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/features/video_feed/presentation/widgets/feed_item.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/widgets/video_grid.dart';

import '../../support/harness.dart';
import '../../support/images.dart';
import '../../support/video_fakes.dart';

final _flight = find.byKey(const ValueKey('video-cover-flight'));

VideoView _video(String id) =>
    videoFixture(id, thumbnailUrl: 'https://cdn.test/$id.png');

/// A grid of videos 'a' and 'b'; tapping one opens [page] full screen.
Future<void> _pumpGrid(
  WidgetTester tester, {
  required VideoView Function(VideoView tapped) page,
  List<VideoView>? videos,
}) async {
  tester.view.physicalSize = const Size(400, 800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await serveImages(tester, width: 90, height: 160);
  final items = videos ?? [_video('a'), _video('b')];
  await tester.pumpWidget(
    wrap(
      Builder(
        builder: (context) => Scaffold(
          body: CustomScrollView(
            slivers: [
              VideoGridSliver(
                state: PagedState(items: items, hasLoaded: true),
                onRetry: () {},
                empty: const SizedBox.shrink(),
                heroList: 'list',
                onVideoTap: (video) => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => Scaffold(
                      body: VideoHeroScope(
                        list: 'list',
                        child: FeedItem(
                          video: page(video),
                          player: null,
                          muted: false,
                          userPaused: false,
                          actions: const FeedItemActions(),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );
  await pumpUntil(tester, () => find.byType(NovaSkeleton).evaluate().isEmpty);
}

/// Taps the first tile and stops half way through the transition.
Future<void> _openFirst(WidgetTester tester) async {
  await tester.tap(find.byType(VideoThumbnailCard).first);
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 150));
}

void main() {
  testWidgets('the tapped cover flies to the video and back', (tester) async {
    await _pumpGrid(tester, page: (tapped) => tapped);
    final tile = tester.getRect(find.byType(VideoThumbnailCard).first);

    await _openFirst(tester);
    expect(_flight, findsOneWidget);
    final width = tester.getRect(_flight).width;
    expect(width, greaterThan(tile.width));
    expect(width, lessThan(400));
    await tester.pumpAndSettle();
    expect(_flight, findsNothing);

    Navigator.of(tester.element(find.byType(FeedItem))).pop();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 150));
    expect(_flight, findsOneWidget);
    await tester.pumpAndSettle();
    expect(_flight, findsNothing);
    expect(find.byType(FeedItem), findsNothing);
  });

  testWidgets('only the tapped tile flies', (tester) async {
    // As after swiping from 'a' to 'b' in the viewer.
    await _pumpGrid(tester, page: (_) => _video('b'));
    await _openFirst(tester);
    expect(_flight, findsNothing);
    await tester.pumpAndSettle();
  });

  testWidgets('a letterboxed video does not fly', (tester) async {
    final wide = _video('a')
        .copyWith(playback: _video('a').playback.copyWith(aspectRatio: 16 / 9));
    await _pumpGrid(tester, videos: [wide], page: (tapped) => tapped);
    await _openFirst(tester);
    expect(_flight, findsNothing);
    await tester.pumpAndSettle();
  });
}
