import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/features/auth/domain/entities/social_provider.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/chat/presentation/controllers/chat_controller.dart';
import 'package:nova_app/features/comments/data/comments_repository.dart';
import 'package:nova_app/features/comments/presentation/controllers/comments_controller.dart';
import 'package:nova_app/features/discover/presentation/discover_providers.dart';
import 'package:nova_app/features/projects/presentation/projects_providers.dart';
import 'package:nova_app/features/search/presentation/search_providers.dart';
import 'package:nova_app/features/settings/presentation/settings_providers.dart';
import 'package:nova_app/features/video_create/presentation/controllers/create_controller.dart';
import 'package:nova_app/features/video_feed/presentation/controllers/feed_controller.dart';
import 'package:nova_app/shared/video/feed_source.dart';

import '../support/fake_http_adapter.dart';
import '../support/fixtures.dart';
import '../support/harness.dart';

void main() {
  late TestHarness h;
  late ProviderContainer container;
  late Completer<void> started;
  late Completer<FakeResponse> response;

  setUp(() async {
    h = await TestHarness.create();
    container = h.container();
    started = Completer<void>();
    response = Completer<FakeResponse>();
  });

  void hold(String method, String path) {
    h.http.on(method, path, (_) {
      started.complete();
      return response.future;
    });
  }

  Future<void> closeScreen(ProviderSubscription<Object?> subscription) async {
    await started.future;
    subscription.close();
    await container.pump();
  }

  for (final fails in [false, true]) {
    final outcome = fails ? 'failure' : 'success';
    final result = fails ? throwsA(isA<OfflineFailure>()) : completes;

    test('project like: $outcome after disposal', () async {
      h.http.onJson('GET', '/projects/p1', 200, {
        'id': 'p1',
        'name': 'Engine',
        'owner': {'id': 'u1', 'username': 'ada', 'displayName': 'Ada'},
      });
      hold('POST', '/projects/p1/like');
      final provider = projectDetailProvider('p1');
      final sub = container.listen(provider, (_, _) {});
      await container.read(provider.future);
      final pending = container.read(provider.notifier).toggleLike();
      await closeScreen(sub);
      expect(container.read(provider.exists), isFalse);
      response.complete(
        fails
            ? FakeResponse.offline()
            : FakeResponse.json(200, {'liked': true, 'likesCount': 7}),
      );
      await expectLater(pending, result);
    });

    test('notification preferences: $outcome after disposal', () async {
      const path = '/me/notification-preferences';
      h.http.onJson('GET', path, 200, <String, Object?>{});
      hold('PATCH', path);
      final sub = container.listen(notificationPrefsProvider, (_, _) {});
      await container.read(notificationPrefsProvider.future);
      final pending = container
          .read(notificationPrefsProvider.notifier)
          .setChannel('likes', push: false);
      await closeScreen(sub);
      expect(container.read(notificationPrefsProvider.exists), isFalse);
      response.complete(
        fails
            ? FakeResponse.offline()
            : FakeResponse.json(200, <String, Object?>{}),
      );
      await expectLater(pending, result);
    });

    test('discovery refresh: $outcome after disposal', () async {
      const path = '/discover/overview';
      h.http.onJson('GET', path, 200, <String, Object?>{});
      final sub = container.listen(discoverOverviewProvider, (_, _) {});
      await container.read(discoverOverviewProvider.future);
      hold('GET', path);
      final pending = container
          .read(discoverOverviewProvider.notifier)
          .refresh();
      await closeScreen(sub);
      expect(container.read(discoverOverviewProvider.exists), isFalse);
      response.complete(
        fails
            ? FakeResponse.offline()
            : FakeResponse.json(200, <String, Object?>{}),
      );
      await expectLater(pending, result);
    });

    test('autocomplete: ignores $outcome after disposal', () async {
      hold('GET', '/search/suggestions');
      final sub = container.listen(searchControllerProvider, (_, _) {});
      container.read(searchControllerProvider.notifier).onTextChanged('dart');
      await closeScreen(sub);
      expect(container.read(searchControllerProvider.exists), isFalse);
      response.complete(
        fails
            ? FakeResponse.offline()
            : FakeResponse.json(200, {
                'queries': ['dart'],
              }),
      );
      await pumpEventQueue();
    });

    test('posting a comment: $outcome after disposal', () async {
      const path = '/videos/v1/comments';
      h.http.onJson('GET', path, 200, {'items': <Object?>[]});
      hold('POST', path);
      final provider = commentsProvider((videoId: 'v1', sort: CommentSort.top));
      final sub = container.listen(provider, (_, _) {});
      await eventually(() => container.read(provider).hasLoaded);
      final pending = container.read(provider.notifier).post('Hello');
      await closeScreen(sub);
      expect(container.read(provider.exists), isFalse);
      response.complete(
        fails
            ? FakeResponse.offline()
            : FakeResponse.json(201, {
                'id': 'c1',
                'videoId': 'v1',
                'body': 'Hello',
                'author': {'id': 'u1', 'username': 'ada', 'displayName': 'Ada'},
              }),
      );
      expect(await pending, fails ? isA<OfflineFailure>() : isNull);
    });
  }

  test('draft deletion returns the failure after disposal', () async {
    h.http.onJson('GET', '/me/drafts', 200, {'items': <Object?>[]});
    hold('DELETE', '/videos/v1');
    final sub = container.listen(draftsProvider, (_, _) {});
    await eventually(() => container.read(draftsProvider).hasLoaded);
    final pending = container.read(draftsProvider.notifier).delete('v1');
    await closeScreen(sub);
    expect(container.read(draftsProvider.exists), isFalse);
    response.complete(FakeResponse.offline());
    expect(await pending, isA<OfflineFailure>());
  });

  test('not interested returns the failure after disposal', () async {
    h.http.onJson('GET', '/videos/v1', 200, {
      'id': 'v1',
      'author': {'id': 'u1', 'username': 'ada', 'displayName': 'Ada'},
    });
    hold('POST', '/videos/v1/not-interested');
    final provider = feedProvider(const SingleVideoSource('v1'));
    final sub = container.listen(provider, (_, _) {});
    await eventually(() => container.read(provider).hasLoaded);
    final pending = container.read(provider.notifier).notInterested('v1');
    await closeScreen(sub);
    expect(container.read(provider.exists), isFalse);
    response.complete(FakeResponse.offline());
    expect(await pending, isA<OfflineFailure>());
  });

  test('disposing chat during initial load skips follow-up reads', () async {
    hold('GET', '/conversations/c1/messages');
    container.read(chatControllerProvider('c1'));
    await started.future;
    container.dispose();
    response.complete(FakeResponse.json(200, {'items': <Object?>[]}));
    await pumpEventQueue();
    expect(h.http.requestsTo('POST', '/conversations/c1/read'), isEmpty);
  });

  test('account deletion still clears tokens and returns the date', () async {
    h.http.onJson('POST', '/auth/login', 200, authResponseJson());
    hold('POST', '/me/delete');
    await container.read(authControllerProvider.future);
    final auth = container.read(authControllerProvider.notifier);
    await auth.login(identifier: 'ada', password: 'secret-pass-1');
    expect(await h.tokenStore.read(), isNotNull);
    final pending = auth.deleteAccount(password: 'secret-pass-1');
    await started.future;
    container.dispose();
    final date = DateTime.utc(2026, 12);
    response.complete(
      FakeResponse.json(200, {'deletionScheduledAt': date.toIso8601String()}),
    );
    expect(await pending, date);
    expect(await h.tokenStore.read(), isNull);
  });

  test('social login after disposal still stores the session', () async {
    hold('POST', '/auth/oauth/google');
    await container.read(authControllerProvider.future);
    final pending = container
        .read(authControllerProvider.notifier)
        .loginWithSocial(provider: SocialProvider.google, idToken: 'id-token');
    await started.future;
    container.dispose();
    response.complete(FakeResponse.json(200, authResponseJson()));
    await expectLater(pending, completes);
    expect((await h.tokenStore.read())?.accessToken, 'access-1');
  });
}
