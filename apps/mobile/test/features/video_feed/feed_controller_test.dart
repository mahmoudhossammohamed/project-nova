import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/features/video_feed/presentation/controllers/feed_controller.dart';
import 'package:nova_app/shared/lists/paged_endpoints.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/feed_source.dart';
import 'package:nova_app/shared/video/video_repository.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/harness.dart';
import '../../support/video_fakes.dart';

void main() {
  late FakeVideoRepository repo;
  late ProviderContainer container;

  FeedNotifier notifier() =>
      container.read(feedProvider(FeedKind.forYou).notifier);
  VideoView videoOf(String id) => container
      .read(feedProvider(FeedKind.forYou))
      .items
      .firstWhere((v) => v.id == id);

  Future<void> load() async {
    container.listen(feedProvider(FeedKind.forYou), (_, _) {});
    await Future<void>.delayed(Duration.zero);
    await Future<void>.delayed(Duration.zero);
  }

  setUp(() {
    repo = FakeVideoRepository()
      ..feedPages = [
        [videoFixture('a'), videoFixture('b', authorId: 'author-2')],
        [videoFixture('c', authorId: 'author-2')],
      ];
    container = ProviderContainer(
      retry: (_, _) => null,
      overrides: [videoRepositoryProvider.overrideWithValue(repo)],
    );
    addTearDown(container.dispose);
  });

  test('loads the first page and paginates with the cursor', () async {
    await load();
    expect(
      container.read(feedProvider(FeedKind.forYou)).items.map((v) => v.id),
      ['a', 'b'],
    );
    expect(container.read(feedProvider(FeedKind.forYou)).canLoadMore, isTrue);
    await notifier().loadMore();
    final state = container.read(feedProvider(FeedKind.forYou));
    expect(state.items.map((v) => v.id), ['a', 'b', 'c']);
    expect(state.hasReachedEnd, isTrue);
    expect(repo.calls, ['feed:for-you:null', 'feed:for-you:c1']);
  });

  test('like is optimistic, then reconciled with the server counter', () async {
    await load();
    final gate = repo.likeGate = Completer<void>();
    final future = notifier().toggleLike('a');
    await Future<void>.delayed(Duration.zero);
    expect(videoOf('a').viewer.liked, isTrue);
    expect(videoOf('a').stats.likes, 11);
    gate.complete();
    expect(await future, isNull);
    expect(videoOf('a').stats.likes, 11);
  });

  test('a failed like rolls back and reports the failure', () async {
    await load();
    repo.likeError = const OfflineFailure();
    final failure = await notifier().toggleLike('a');
    expect(failure, isA<OfflineFailure>());
    expect(videoOf('a').viewer.liked, isFalse);
    expect(videoOf('a').stats.likes, 10);
  });

  test('a disposed viewer returns the original like failure', () async {
    repo.readyVideo = videoFixture('solo');
    final provider = feedProvider(const SingleVideoSource('solo'));
    final sub = container.listen(provider, (_, _) {});
    await eventually(() => container.read(provider).hasLoaded);
    final gate = repo.likeGate = Completer<void>();
    final pending = container.read(provider.notifier).toggleLike('solo');
    expect(repo.calls, contains('like:solo:true'));
    sub.close();
    await container.pump();
    expect(container.read(provider.exists), isFalse);
    const failure = OfflineFailure();
    gate.completeError(failure);
    expect(await pending, same(failure));
  });

  test('a second like tap while one is in flight is ignored', () async {
    await load();
    final gate = repo.likeGate = Completer<void>();
    final first = notifier().toggleLike('a');
    await Future<void>.delayed(Duration.zero);
    expect(await notifier().toggleLike('a'), isNull);
    gate.complete();
    await first;
    expect(repo.calls.where((c) => c.startsWith('like')), hasLength(1));
  });

  test('unlike decrements and never goes below zero', () async {
    repo.feedPages = [
      [videoFixture('z', likes: 0, liked: true)],
    ];
    await load();
    await notifier().toggleLike('z');
    expect(videoOf('z').viewer.liked, isFalse);
    expect(videoOf('z').stats.likes, 9);
  });

  test('save is optimistic and rolls back on failure', () async {
    await load();
    repo.saveError = const ServerFailure();
    final gate = repo.saveGate = Completer<void>();
    final future = notifier().toggleSave('a');
    await Future<void>.delayed(Duration.zero);
    expect(videoOf('a').viewer.saved, isTrue);
    gate.complete();
    expect(await future, isA<ServerFailure>());
    expect(videoOf('a').viewer.saved, isFalse);
    expect(videoOf('a').stats.saves, 2);
  });

  test(
    'follow flips every video of the creator and rolls back together',
    () async {
      await load();
      await notifier().loadMore();
      repo.followError = const OfflineFailure();
      final gate = repo.followGate = Completer<void>();
      final future = notifier().toggleFollow('b');
      await Future<void>.delayed(Duration.zero);
      expect(videoOf('b').viewer.isFollowingAuthor, isTrue);
      expect(videoOf('c').viewer.isFollowingAuthor, isTrue);
      expect(videoOf('a').viewer.isFollowingAuthor, isFalse);
      gate.complete();
      await future;
      expect(videoOf('b').viewer.isFollowingAuthor, isFalse);
      expect(videoOf('c').viewer.isFollowingAuthor, isFalse);
    },
  );

  test('comment counter follows adjustments and stays non-negative', () async {
    await load();
    notifier().adjustCommentCount('a', 2);
    expect(videoOf('a').stats.comments, 5);
    notifier().adjustCommentCount('a', -100);
    expect(videoOf('a').stats.comments, 0);
  });

  group('other viewer sources', () {
    test('a single video loads once and has no further pages', () async {
      repo.readyVideo = videoFixture('solo');
      const source = SingleVideoSource('solo');
      container.listen(feedProvider(source), (_, _) {});
      await Future<void>.delayed(Duration.zero);
      await Future<void>.delayed(Duration.zero);
      final state = container.read(feedProvider(source));
      expect(state.items.map((v) => v.id), ['solo']);
      expect(state.canLoadMore, isFalse);
      expect(repo.calls, ['video:solo']);
    });

    test('a grid viewer starts from the grid items and continues the '
        'cursor', () async {
      final h = await TestHarness.create();
      h.http.onSequence('GET', '/hashtags/nova/videos', [
        (_) => FakeResponse.json(200, {
          'items': [videoFixture('g1').toJson(), videoFixture('g2').toJson()],
          'nextCursor': 'next',
        }),
        (_) => FakeResponse.json(200, {
          'items': [videoFixture('g3').toJson()],
          'nextCursor': null,
        }),
      ]);
      final c = h.container();
      const endpoint = PagedEndpoint('/hashtags/nova/videos');
      c.listen(pagedVideosProvider(endpoint), (_, _) {});
      await eventually(
        () => c.read(pagedVideosProvider(endpoint)).items.isNotEmpty,
      );
      expect(c.read(pagedVideosProvider(endpoint)).items, hasLength(2));

      const source = VideoListSource(endpoint, startVideoId: 'g2');
      c.listen(feedProvider(source), (_, _) {});
      expect(c.read(feedProvider(source)).items.map((v) => v.id), ['g1', 'g2']);
      await c.read(feedProvider(source).notifier).loadMore();
      expect(c.read(feedProvider(source)).items.map((v) => v.id), [
        'g1',
        'g2',
        'g3',
      ]);
      expect(h.http.requestsTo('GET', '/hashtags/nova/videos'), hasLength(2));
    });
  });
}
