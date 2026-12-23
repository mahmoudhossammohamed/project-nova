import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/app/nova_app.dart';
import 'package:nova_app/core/performance/app_timings.dart';
import 'package:nova_app/features/auth/domain/entities/auth_state.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/video_feed/presentation/controllers/feed_controller.dart';
import 'package:nova_app/features/video_feed/presentation/screens/home_screen.dart';
import 'package:nova_app/shared/video/player_providers.dart';
import 'package:nova_app/shared/video/video_repository.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fake_player.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

/// Instant feed: the whole app, started from a saved session.
void main() {
  late List<FakeHandle> players;
  setUp(() => players = []);

  /// The previous launch left user-1's profile and feed; `/me` answers.
  Future<TestHarness> savedSession({
    List<Map<String, Object?>>? feed,
    Duration age = Duration.zero,
    bool online = true,
  }) async {
    final h = await TestHarness.create(
      preferences: {'nova.pref.onboardingSeen': true},
      tokens: sessionOf('user-1'),
      online: online,
    );
    h.snapshots.documents
      ..['profile'] = savedDocument('user-1', meJson())
      ..['feed'] = savedDocument('user-1', {
        'items': feed ?? [videoJson('v1'), videoJson('v2'), videoJson('v3')],
      }, age: age);
    signedInRoutes(h);
    return h;
  }

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<ProviderContainer> pumpApp(WidgetTester tester, TestHarness h) async {
    tester.view.physicalSize = const Size(400, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        retry: (_, _) => null,
        overrides: [
          ...h.overrides,
          playerHandleFactoryProvider.overrideWithValue((source) {
            final player = FakeHandle(
              source,
              failInit: source.location.contains('expired'),
            );
            players.add(player);
            return player;
          }),
        ],
        child: const NovaApp(),
      ),
    );
    await settle(tester);
    return ProviderScope.containerOf(tester.element(find.byType(NovaApp)));
  }

  void serveFeed(TestHarness h, List<Map<String, Object?>> items) =>
      h.http.onJson('GET', '/feed/for-you', 200, {
        'items': items,
        'nextCursor': null,
      });

  /// `GET /feed/for-you` answers only once the returned gate completes.
  Completer<void> slowFeed(TestHarness h, List<Map<String, Object?>> items) {
    final gate = Completer<void>();
    h.http.on('GET', '/feed/for-you', (_) async {
      await gate.future;
      return FakeResponse.json(200, {'items': items, 'nextCursor': null});
    });
    return gate;
  }

  Finder caption(String id) =>
      find.textContaining('Caption $id', findRichText: true);

  List<String> feedIds(ProviderContainer c) => [
    for (final v in c.read(feedProvider(FeedKind.forYou)).items) v.id,
  ];

  testWidgets(
    'slow network: shows the saved feed and keeps the watched video',
    (tester) async {
      final h = await savedSession();
      final gate = slowFeed(h, [
        videoJson('new1'),
        videoJson('v2'),
        videoJson('new2'),
      ]);
      final c = await pumpApp(tester, h);
      expect(caption('v1'), findsOneWidget);
      expect(c.read(appTimingsProvider).startToFirstScreen, isNotNull);

      await tester.drag(find.byType(PageView), const Offset(0, -500));
      await settle(tester);
      final watched = players.lastWhere(
        (p) => p.source.location.endsWith('/v2.mp4'),
      );
      watched.value = watched.value.copyWith(
        position: const Duration(milliseconds: 40),
      );
      await tester.pump();
      expect(c.read(appTimingsProvider).lastSwipeToFirstFrame, isNotNull);

      gate.complete();
      await settle(tester);
      expect(caption('v2'), findsOneWidget);
      expect(watched.disposed, isFalse); // the same player keeps playing
      expect(feedIds(c), ['v1', 'v2', 'new1', 'new2']);

      // The next launch opens with the new page at once.
      await tester.pumpWidget(const SizedBox());
      slowFeed(h, []);
      await pumpApp(tester, h);
      expect(caption('new1'), findsOneWidget);
    },
  );

  testWidgets('offline start shows the saved app, then refreshes online', (
    tester,
  ) async {
    final h = await savedSession(online: false);
    h.http
      ..on('GET', '/me', (_) => FakeResponse.offline())
      ..on('GET', '/feed/for-you', (_) => FakeResponse.offline());
    final c = await pumpApp(tester, h);
    expect(find.byType(HomeScreen), findsOneWidget);
    expect(caption('v1'), findsOneWidget);

    h.http.onJson('GET', '/me', 200, meJson());
    serveFeed(h, [videoJson('new1')]);
    h.connectivity.setOnline(online: true);
    await settle(tester);
    expect(feedIds(c), ['v1', 'new1']);
    final auth = c.read(authStateProvider) as AuthAuthenticated;
    expect(auth.confirmed, isTrue);
  });

  testWidgets('a saved page older than 24 hours is dropped', (tester) async {
    final h = await savedSession(age: const Duration(hours: 25));
    final gate = slowFeed(h, [videoJson('new1')]);
    await pumpApp(tester, h);
    expect(caption('v1'), findsNothing);
    expect(h.snapshots.documents, isNot(contains('feed')));

    gate.complete();
    await settle(tester);
    expect(caption('new1'), findsOneWidget);
  });

  testWidgets('account switch: the next user never sees the old feed', (
    tester,
  ) async {
    final h = await savedSession();
    final c = await pumpApp(tester, h);
    expect(caption('v1'), findsOneWidget);
    h.http
      ..onJson('POST', '/auth/logout', 204)
      ..onJson(
        'POST',
        '/auth/login',
        200,
        authResponseJson(
          user: meJson(id: 'user-2'),
          access: fakeJwt('user-2'),
        ),
      );
    final gate = slowFeed(h, [videoJson('b1')]);
    final auth = c.read(authControllerProvider.notifier);
    final requested = h.http.requestsTo('GET', '/feed/for-you').length;

    unawaited(auth.logout());
    await settle(tester);
    expect(h.snapshots.documents, isEmpty);
    // Signed out: nothing reloads the feed without a session.
    expect(h.http.requestsTo('GET', '/feed/for-you'), hasLength(requested));
    unawaited(auth.login(identifier: 'grace', password: 'secret-pass-1'));
    await settle(tester);
    expect(find.byType(HomeScreen), findsOneWidget);
    expect(caption('v1'), findsNothing); // while their own feed loads
    expect(feedIds(c), isEmpty);

    gate.complete();
    await settle(tester);
    expect(caption('b1'), findsOneWidget);
    expect(
      h.snapshots.documents['feed'],
      allOf(contains('"account":"user-2"'), isNot(contains('Caption v1'))),
    );
  });

  testWidgets('an expired link is fetched again and the video plays', (
    tester,
  ) async {
    final h = await savedSession(
      feed: [videoJson('v1', mp4Url: 'https://cdn.test/expired/v1.mp4')],
    );
    serveFeed(h, [videoJson('other')]);
    h.http.onJson(
      'GET',
      '/videos/v1',
      200,
      videoJson('v1', mp4Url: 'https://cdn.test/fresh/v1.mp4'),
    );
    await pumpApp(tester, h);
    final fresh = players.singleWhere(
      (p) => p.source.location.contains('/fresh/'),
    );
    expect(fresh.initialised, isTrue);
    expect(fresh.playing, isTrue);
    expect(h.http.requestsTo('GET', '/videos/v1'), hasLength(1));
  });

  testWidgets('signed links are not saved; missing ones are fetched', (
    tester,
  ) async {
    final h = await savedSession(
      feed: [
        {...videoJson('v1'), 'playback': <String, Object?>{}},
      ],
    );
    serveFeed(h, [
      videoJson('p1', mp4Url: 'https://cdn.test/p1.mp4?exp=9&sig=s1'),
    ]);
    h.http.onJson(
      'GET',
      '/videos/v1',
      200,
      videoJson('v1', mp4Url: 'https://cdn.test/v1.mp4?exp=9&sig=s2'),
    );
    await pumpApp(tester, h);
    expect(
      players.map((p) => p.source.location),
      contains('https://cdn.test/v1.mp4?exp=9&sig=s2'),
    );
    expect(h.snapshots.documents['feed'], contains('p1'));
    expect(h.snapshots.documents['feed'], isNot(contains('sig=')));
  });

  testWidgets('hiding a video drops the saved page', (tester) async {
    final h = await savedSession();
    serveFeed(h, [videoJson('v1'), videoJson('v2')]);
    h.http.onJson('POST', '/videos/v2/not-interested', 204);
    final c = await pumpApp(tester, h);
    expect(h.snapshots.documents, contains('feed'));

    unawaited(
      c.read(feedProvider(FeedKind.forYou).notifier).notInterested('v2'),
    );
    await settle(tester);
    expect(h.snapshots.documents, isNot(contains('feed')));
  });
}
