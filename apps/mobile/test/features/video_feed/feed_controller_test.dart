import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/features/video_feed/presentation/controllers/feed_controller.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/video_repository.dart';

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
}
