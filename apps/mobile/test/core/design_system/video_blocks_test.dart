import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';

import '../../support/harness.dart';

void main() {
  group('VideoActionRail', () {
    testWidgets('formats counts compactly and labels each action', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      final taps = <String>[];
      await pumpWrapped(
        tester,
        VideoActionRail(
          likeCount: 1200,
          commentCount: 1,
          saveCount: 0,
          shareCount: 15300,
          isLiked: true,
          onLike: () => taps.add('like'),
          onComment: () => taps.add('comment'),
          onSave: () => taps.add('save'),
          onShare: () => taps.add('share'),
        ),
      );
      expect(find.text('1.2K'), findsOneWidget);
      expect(find.text('15.3K'), findsOneWidget);
      expect(find.bySemanticsLabel('Like, 1.2K likes'), findsOneWidget);
      expect(find.bySemanticsLabel('Comments, 1 comment'), findsOneWidget);

      await tester.tap(find.bySemanticsLabel('Like, 1.2K likes'));
      await tester.tap(find.bySemanticsLabel('Comments, 1 comment'));
      await tester.tap(find.bySemanticsLabel('Save, 0 saves'));
      await tester.tap(find.bySemanticsLabel('Share, 15.3K shares'));
      expect(taps, ['like', 'comment', 'save', 'share']);
      handle.dispose();
    });

    testWidgets('liked state is exposed as toggled', (tester) async {
      final handle = tester.ensureSemantics();
      await pumpWrapped(
        tester,
        VideoActionRail(
          likeCount: 3,
          commentCount: 0,
          saveCount: 0,
          shareCount: 0,
          isLiked: true,
          onLike: () {},
        ),
      );
      final node = tester.getSemantics(find.bySemanticsLabel('Like, 3 likes'));
      expect(
        node,
        isSemantics(isButton: true, hasToggledState: true, isToggled: true),
      );
      handle.dispose();
    });

    testWidgets('renders in Arabic RTL with localised compact counts', (
      tester,
    ) async {
      await pumpWrapped(
        tester,
        const VideoActionRail(
          likeCount: 1200,
          commentCount: 3,
          saveCount: 0,
          shareCount: 0,
        ),
        locale: const Locale('ar'),
      );
      expect(tester.takeException(), isNull);
      expect(find.textContaining('ألف'), findsOneWidget);
    });
  });

  group('VideoCreatorOverlay', () {
    testWidgets('shows creator, hashtags/mentions and handles taps', (
      tester,
    ) async {
      final tags = <String>[];
      final mentions = <String>[];
      var follows = 0;
      await pumpWrapped(
        tester,
        VideoCreatorOverlay(
          username: 'ada',
          displayName: 'Ada',
          isVerified: true,
          caption: 'Launch day #nova with @grace',
          onFollowTap: () => follows++,
          onHashtagTap: tags.add,
          onMentionTap: mentions.add,
          sound: const VideoSoundInfo(isOriginal: true),
        ),
      );
      expect(find.text('@ada'), findsOneWidget);
      expect(find.text('Follow'), findsOneWidget);
      expect(find.text('Original sound – ada'), findsOneWidget);

      await tester.tap(find.text('Follow'));
      expect(follows, 1);

      await tester.tapOnText(find.textRange.ofSubstring('#nova'));
      await tester.tapOnText(find.textRange.ofSubstring('@grace'));
      expect(tags, ['nova']);
      expect(mentions, ['grace']);
    });

    testWidgets('large text moves Follow below instead of hiding the name', (
      tester,
    ) async {
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await pumpWrapped(
        tester,
        SizedBox(
          width: 216, // the feed's info column on a 320 px phone
          child: VideoCreatorOverlay(
            username: 'ada_lovelace',
            onFollowTap: () {},
          ),
        ),
      );
      final name = tester.getRect(find.text('@ada_lovelace'));
      expect(name.width, greaterThan(100));
      expect(tester.getRect(find.text('Follow')).top, greaterThan(name.bottom));
    });

    testWidgets('following state swaps the button label', (tester) async {
      await pumpWrapped(
        tester,
        const VideoCreatorOverlay(username: 'ada', isFollowing: true),
      );
      expect(find.text('Following'), findsOneWidget);
    });

    testWidgets('long captions can be expanded and collapsed', (tester) async {
      await pumpWrapped(
        tester,
        VideoCreatorOverlay(username: 'ada', caption: 'word ' * 60),
      );
      expect(find.text('more'), findsOneWidget);
      await tester.tap(find.text('more'));
      await tester.pump();
      expect(find.text('less'), findsOneWidget);
    });
  });

  group('VideoThumbnailCard', () {
    testWidgets('shows duration and views, and keeps its aspect ratio', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      var taps = 0;
      await pumpWrapped(
        tester,
        SizedBox(
          width: 150,
          child: VideoThumbnailCard(
            duration: const Duration(minutes: 1, seconds: 5),
            viewCount: 2500,
            caption: 'Sunset',
            onTap: () => taps++,
          ),
        ),
      );
      expect(find.text('1:05'), findsOneWidget);
      expect(find.text('2.5K'), findsOneWidget);
      expect(
        tester.getSize(find.byType(VideoThumbnailCard)).aspectRatio,
        closeTo(0.75, 0.01),
      );
      await tester.tap(find.byType(VideoThumbnailCard));
      expect(taps, 1);
      handle.dispose();
    });

    testWidgets('missing thumbnail renders a placeholder without errors', (
      tester,
    ) async {
      await pumpWrapped(
        tester,
        const SizedBox(width: 120, child: VideoThumbnailCard()),
      );
      expect(tester.takeException(), isNull);
    });
  });

  group('VideoProgressBar', () {
    testWidgets('exposes position as a value and supports a11y seeking', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      Duration? seeked;
      await pumpWrapped(
        tester,
        SizedBox(
          width: 300,
          child: VideoProgressBar(
            position: const Duration(seconds: 10),
            duration: const Duration(seconds: 60),
            onSeekEnd: (d) => seeked = d,
          ),
        ),
      );
      final node = tester.getSemantics(find.bySemanticsLabel('Video progress'));
      expect(node.value, '0:10 of 1:00');

      tester.semantics.increase(find.semantics.byLabel('Video progress'));
      await tester.pump();
      expect(seeked, const Duration(seconds: 15));
      handle.dispose();
    });

    testWidgets('dragging reports a clamped seek position', (tester) async {
      Duration? seeked;
      await pumpWrapped(
        tester,
        SizedBox(
          width: 300,
          child: VideoProgressBar(
            position: Duration.zero,
            duration: const Duration(seconds: 60),
            onSeekEnd: (d) => seeked = d,
          ),
        ),
      );
      final center = tester.getCenter(find.byType(VideoProgressBar));
      await tester.dragFrom(center, const Offset(1000, 0));
      expect(seeked, isNotNull);
      expect(seeked!, lessThanOrEqualTo(const Duration(seconds: 60)));
    });

    testWidgets('a zero duration does not crash', (tester) async {
      await pumpWrapped(
        tester,
        const SizedBox(
          width: 300,
          child: VideoProgressBar(
            position: Duration(seconds: 3),
            duration: Duration.zero,
          ),
        ),
      );
      expect(tester.takeException(), isNull);
    });
  });

  group('FullScreenVideoFrame', () {
    const portrait = Size(360, 800);

    Future<Rect> videoRect(
      WidgetTester tester, {
      required double aspect,
      required Size viewport,
    }) async {
      await pumpWrapped(
        tester,
        FullScreenVideoFrame(
          aspectRatio: aspect,
          video: const SizedBox.expand(key: Key('video')),
        ),
        size: viewport,
      );
      return tester.getRect(find.byKey(const Key('video')));
    }

    testWidgets('a 9:16 video covers a tall portrait viewport', (tester) async {
      final rect = await videoRect(tester, aspect: 9 / 16, viewport: portrait);
      expect(rect.width, greaterThanOrEqualTo(360 - 1));
      expect(rect.height, greaterThanOrEqualTo(800 - 1));
      expect(rect.size.aspectRatio, closeTo(9 / 16, 0.01));
    });

    testWidgets('a landscape video is letterboxed, never stretched', (
      tester,
    ) async {
      final rect = await videoRect(tester, aspect: 16 / 9, viewport: portrait);
      expect(rect.width, closeTo(360, 1));
      expect(rect.size.aspectRatio, closeTo(16 / 9, 0.02));
      expect(rect.height, lessThan(800));
      expect(rect.center.dy, closeTo(400, 1));
    });

    testWidgets('invalid aspect ratios fall back safely', (tester) async {
      await videoRect(tester, aspect: 0, viewport: portrait);
      expect(tester.takeException(), isNull);
    });
  });

  group('NovaBottomBar', () {
    testWidgets('five labelled destinations, centre Create, inbox badge', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      final picked = <NovaDestination>[];
      await pumpWrapped(
        tester,
        NovaBottomBar(
          selected: NovaDestination.home,
          inboxBadgeCount: 4,
          onDestinationSelected: picked.add,
        ),
      );
      for (final label in ['Home', 'Discover', 'Create', 'Profile']) {
        expect(find.bySemanticsLabel(RegExp('^$label')), findsOneWidget);
      }
      expect(find.bySemanticsLabel(RegExp('^Inbox')), findsOneWidget);
      expect(find.text('4'), findsOneWidget);

      await tester.tap(find.bySemanticsLabel(RegExp('^Create')));
      await tester.tap(find.bySemanticsLabel(RegExp('^Profile')));
      expect(picked, [NovaDestination.create, NovaDestination.profile]);

      final centre = tester.getCenter(find.bySemanticsLabel(RegExp('^Create')));
      expect(centre.dx, closeTo(400, 2));
      handle.dispose();
    });

    testWidgets('mirrors in RTL: Home sits on the right', (tester) async {
      await pumpWrapped(
        tester,
        NovaBottomBar(selected: null, onDestinationSelected: (_) {}),
        locale: const Locale('ar'),
      );
      final home = tester.getCenter(find.byIcon(NovaDestination.home.icon));
      final profile = tester.getCenter(
        find.byIcon(NovaDestination.profile.icon),
      );
      expect(home.dx, greaterThan(profile.dx));
    });
  });
}
