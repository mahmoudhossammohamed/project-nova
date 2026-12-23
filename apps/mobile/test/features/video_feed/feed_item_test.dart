import 'package:flutter/gestures.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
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

  /// A pooled player whose fake handle the test drives.
  Future<(PooledPlayer, FakeHandle)> scripted() async {
    late FakeHandle handle;
    final pool = VideoControllerPool(factory: (s) => handle = FakeHandle(s))
      ..updateWindow(const [
        PoolRequest(
          id: 'a',
          sources: [PlayerSource.network('https://cdn.test/a.mp4')],
        ),
      ]);
    addTearDown(pool.dispose);
    final p = pool['a']!;
    await p.settled;
    return (p, handle);
  }

  final videoLayer = find.byKey(const ValueKey('feed-video'));

  double videoOpacity(WidgetTester tester) => tester
      .widget<Opacity>(
        find.descendant(of: videoLayer, matching: find.byType(Opacity)),
      )
      .opacity;

  final withPoster = videoFixture('a', thumbnailUrl: 'https://cdn.test/a.jpg');

  testWidgets('keeps the poster until the first frame, then crossfades', (
    tester,
  ) async {
    final (p, handle) = await scripted();
    await pumpItem(tester, withPoster, p: p);
    final poster = find.byType(NovaNetworkImage);
    final frame = tester.getRect(poster);
    expect(videoOpacity(tester), 0);

    // The player's own aspect ratio never moves the poster.
    handle.value = handle.value.copyWith(aspectRatio: 1.5);
    await tester.pump();
    expect(tester.getRect(poster), frame);

    handle.value = handle.value.copyWith(
      position: const Duration(milliseconds: 100),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(videoOpacity(tester), inExclusiveRange(0, 1));
    expect(poster, findsOneWidget);

    await tester.pump(const Duration(milliseconds: 200));
    await tester.pump();
    expect(videoOpacity(tester), 1);
    expect(poster, findsNothing);

    // Looping back to the start keeps the video on screen.
    handle.value = handle.value.copyWith(position: Duration.zero);
    await tester.pump();
    expect(videoOpacity(tester), 1);
    expect(poster, findsNothing);
  });

  testWidgets('a playback failure brings the poster back', (tester) async {
    final (p, handle) = await scripted();
    await pumpItem(tester, withPoster, p: p);
    handle.value = handle.value.copyWith(position: const Duration(seconds: 1));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump();
    expect(find.byType(NovaNetworkImage), findsNothing);

    handle.value = handle.value.copyWith(hasError: true);
    await tester.pump();
    expect(videoLayer, findsNothing);
    expect(find.byType(NovaNetworkImage), findsOneWidget);
    expect(find.text('This video couldn’t be played.'), findsOneWidget);
  });

  testWidgets('shows a spinner only after 400 ms of buffering', (tester) async {
    final (p, handle) = await scripted();
    await pumpItem(tester, videoFixture('a'), p: p);
    final spinner = find.byType(CircularProgressIndicator);
    void buffering(bool value) =>
        handle.value = handle.value.copyWith(isBuffering: value);

    buffering(true);
    await tester.pump(const Duration(milliseconds: 399));
    expect(spinner, findsNothing);
    await tester.pump(const Duration(milliseconds: 1));
    expect(spinner, findsOneWidget);
    buffering(false);
    await tester.pump();
    expect(spinner, findsNothing);

    // A short stall never shows it.
    buffering(true);
    await tester.pump(const Duration(milliseconds: 300));
    buffering(false);
    await tester.pump(const Duration(milliseconds: 300));
    expect(spinner, findsNothing);
  });

  testWidgets('with reduce motion the video appears without a fade', (
    tester,
  ) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    final (p, handle) = await scripted();
    await pumpItem(tester, withPoster, p: p);
    handle.value = handle.value.copyWith(
      position: const Duration(milliseconds: 100),
    );
    await tester.pump();
    expect(videoOpacity(tester), 1);
    expect(find.byType(NovaNetworkImage), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a double tap likes once, with a heart and a haptic', (
    tester,
  ) async {
    final haptics = recordHaptics(tester);
    var likes = 0;
    var toggles = 0;
    await pumpItem(
      tester,
      videoFixture('a'),
      actions: FeedItemActions(
        onLike: () => likes++,
        onTogglePlay: () => toggles++,
      ),
    );
    const spot = Offset(150, 250);
    await tester.tapAt(spot);
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tapAt(spot);
    await tester.pump();
    expect((likes, toggles), (1, 0));
    expect(haptics, ['HapticFeedbackType.lightImpact']);
    expect(tester.getCenter(find.byType(LikeBurst)), spot);

    await tester.pumpAndSettle();
    expect(find.byType(LikeBurst), findsNothing);
  });

  testWidgets('a double tap never unlikes; a single tap still pauses', (
    tester,
  ) async {
    var likes = 0;
    var toggles = 0;
    await pumpItem(
      tester,
      videoFixture('a', liked: true),
      actions: FeedItemActions(
        onLike: () => likes++,
        onTogglePlay: () => toggles++,
      ),
    );
    const spot = Offset(150, 250);
    await tester.tapAt(spot);
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tapAt(spot);
    await tester.pump();
    expect((likes, toggles), (0, 0));
    expect(find.byType(LikeBurst), findsOneWidget);
    await tester.pumpAndSettle();

    await tester.tapAt(spot);
    await tester.pump(kDoubleTapTimeout);
    expect((likes, toggles), (0, 1));
  });

  testWidgets('like and save on the rail give a light haptic', (tester) async {
    final haptics = recordHaptics(tester);
    var saves = 0;
    await pumpItem(
      tester,
      videoFixture('a'),
      actions: FeedItemActions(onLike: () {}, onSave: () => saves++),
    );
    await tester.tap(find.byIcon(Icons.favorite_border_rounded));
    await tester.tap(find.byIcon(Icons.bookmark_border_rounded));
    expect(saves, 1);
    expect(haptics, List.filled(2, 'HapticFeedbackType.lightImpact'));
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
