import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/features/video_feed/playback/video_controller_pool.dart';
import 'package:nova_app/features/video_feed/presentation/widgets/feed_item.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/player_handle.dart';

import '../../support/fake_player.dart';
import '../../support/harness.dart';
import '../../support/video_fakes.dart';

void main() {
  Future<PooledPlayer> player({bool failInit = false}) async {
    final pool =
        VideoControllerPool(factory: (s) => FakeHandle(s, failInit: failInit))
          ..updateWindow(const [
            PoolRequest(
              id: 'a',
              sources: [PlayerSource.network('https://cdn.test/a.mp4')],
            ),
          ]);
    addTearDown(pool.dispose);
    final p = pool['a']!;
    await p.settled;
    return p;
  }

  Future<void> pumpItem(
    WidgetTester tester,
    VideoView video, {
    PooledPlayer? p,
    FeedItemActions actions = const FeedItemActions(),
    bool muted = false,
    bool userPaused = false,
    Locale locale = const Locale('en'),
    Brightness brightness = Brightness.light,
  }) async {
    tester.view.physicalSize = const Size(400, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      wrap(
        Scaffold(
          body: FeedItem(
            video: video,
            player: p,
            muted: muted,
            userPaused: userPaused,
            actions: actions,
          ),
        ),
        locale: locale,
        brightness: brightness,
      ),
    );
    await tester.pump();
  }

  testWidgets('shows creator, caption, hashtag, counts and actions', (
    tester,
  ) async {
    var likes = 0;
    var comments = 0;
    var tag = '';
    await pumpItem(
      tester,
      videoFixture('a', caption: 'Hello world'),
      actions: FeedItemActions(
        onLike: () => likes++,
        onComment: () => comments++,
        onHashtag: (t) => tag = t,
      ),
    );
    expect(find.textContaining('@ada'), findsWidgets);
    expect(find.textContaining('Hello world'), findsOneWidget);
    expect(find.textContaining('1.5K'), findsWidgets);
    await tester.tap(find.bySemanticsLabel(RegExp('Like')).first);
    await tester.tap(find.bySemanticsLabel(RegExp('Comment')).first);
    expect(likes, 1);
    expect(comments, 1);
    expect(find.textContaining('#nova'), findsOneWidget);
    await tester.tapOnText(find.textRange.ofSubstring('#nova'));
    expect(tag, 'nova');
  });

  testWidgets('tapping the video toggles play; paused shows the icon', (
    tester,
  ) async {
    var toggles = 0;
    final p = await player();
    await pumpItem(
      tester,
      videoFixture('a'),
      p: p,
      userPaused: true,
      actions: FeedItemActions(onTogglePlay: () => toggles++),
    );
    expect(find.byIcon(Icons.play_arrow_rounded), findsOneWidget);
    await tester.tapAt(const Offset(200, 300));
    expect(toggles, 1);
  });

  testWidgets('mute button reflects state and is a 48dp target', (
    tester,
  ) async {
    var mutes = 0;
    await pumpItem(
      tester,
      videoFixture('a'),
      muted: true,
      actions: FeedItemActions(onToggleMute: () => mutes++),
    );
    final button = find.byTooltip('Unmute');
    expect(button, findsOneWidget);
    expect(tester.getSize(button).shortestSide, greaterThanOrEqualTo(48));
    await tester.tap(button);
    expect(mutes, 1);
  });

  testWidgets('playback error shows a retry', (tester) async {
    var retries = 0;
    final p = await player(failInit: true);
    await pumpItem(
      tester,
      videoFixture('a'),
      p: p,
      actions: FeedItemActions(onRetry: () => retries++),
    );
    expect(find.text('This video couldn’t be played.'), findsOneWidget);
    await tester.tap(find.text('Try again'));
    expect(retries, 1);
  });

  for (final brightness in Brightness.values) {
    testWidgets('renders in Arabic (${brightness.name}) with RTL rail', (
      tester,
    ) async {
      await pumpItem(
        tester,
        videoFixture('a', caption: 'مرحبا #nova'),
        locale: const Locale('ar'),
        brightness: brightness,
        actions: FeedItemActions(onLike: () {}, onMore: () {}),
      );
      expect(tester.takeException(), isNull);
      final like = tester.getCenter(
        find.byIcon(Icons.favorite_border_rounded).first,
      );
      expect(like.dx, lessThan(200));
    });
  }
}
