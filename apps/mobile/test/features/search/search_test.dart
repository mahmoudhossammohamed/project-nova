import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/search/data/search_repository.dart';
import 'package:nova_app/features/search/domain/search_models.dart';
import 'package:nova_app/features/search/presentation/search_providers.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

void main() {
  group('SearchController', () {
    test('debounces keystrokes into one suggestions request', () async {
      final h = await TestHarness.create();
      h.http.onJson('GET', '/search/suggestions', 200, {
        'queries': ['flutter'],
        'users': <Object?>[],
        'hashtags': <Object?>[],
      });
      final c = ProviderContainer(
        retry: (_, _) => null,
        overrides: [
          ...h.overrides,
          searchDebounceProvider.overrideWithValue(
            const Duration(milliseconds: 20),
          ),
        ],
      );
      addTearDown(c.dispose);
      c.listen(searchControllerProvider, (_, _) {});
      final controller = c.read(searchControllerProvider.notifier)
        ..onTextChanged('f')
        ..onTextChanged('fl')
        ..onTextChanged('flu');
      await eventually(
        () => c.read(searchControllerProvider).suggestions != null,
      );

      expect(h.http.requestsTo('GET', '/search/suggestions'), hasLength(1));
      expect(
        h.http.requestsTo('GET', '/search/suggestions').single.queryParameters,
        {'q': 'flu'},
      );
      expect(c.read(searchControllerProvider).suggestions?.queries, [
        'flutter',
      ]);

      controller.submit('flutter');
      expect(c.read(searchControllerProvider).submitted, 'flutter');
      expect(c.read(searchControllerProvider).suggestions, isNull);

      controller.onTextChanged('');
      expect(c.read(searchControllerProvider).submitted, isNull);
    });

    test('clearing the field drops the pending suggestions', () async {
      final h = await TestHarness.create();
      final c = h.container();
      c.listen(searchControllerProvider, (_, _) {});
      c.read(searchControllerProvider.notifier)
        ..onTextChanged('abc')
        ..clear();
      expect(c.read(searchControllerProvider).text, isEmpty);
      await Future<void>.delayed(const Duration(milliseconds: 400));
      expect(h.http.requestsTo('GET', '/search/suggestions'), isEmpty);
    });
  });

  group('SearchHistoryNotifier', () {
    Future<ProviderContainer> seeded(TestHarness h) async {
      h.http
        ..onJson('GET', '/me', 200, {
          'id': 'user-1',
          'email': 'a@b.c',
          'username': 'ada',
          'role': 'USER',
          'status': 'ACTIVE',
          'emailVerified': true,
          'isPrivate': false,
          'isVerified': false,
          'profile': {'displayName': 'Ada'},
          'settings': <String, Object?>{},
          'counts': <String, Object?>{},
          'createdAt': '2025-01-01T00:00:00.000Z',
        })
        ..onJson('GET', '/search/history', 200, {
          'items': [
            {'id': 'h1', 'query': 'dart'},
            {'id': 'h2', 'query': 'flutter'},
          ],
        });
      final c = h.container();
      return c;
    }

    test('delete rolls back when the request fails', () async {
      final h = await TestHarness.create(tokens: seededTokens);
      final c = await seeded(h);
      h.http.on(
        'DELETE',
        '/search/history/h1',
        (_) => FakeResponse.apiError(500, 'INTERNAL'),
      );
      c.listen(searchHistoryProvider, (_, _) {});
      await c.read(authControllerProvider.future);
      final list = await c.read(searchHistoryProvider.future);
      expect(list.map((e) => e.id), ['h1', 'h2']);

      await expectLater(
        c.read(searchHistoryProvider.notifier).remove('h1'),
        throwsA(isA<AppFailure>()),
      );
      expect(c.read(searchHistoryProvider).value?.map((e) => e.id), [
        'h1',
        'h2',
      ]);
    });
  });

  test('repository pages results with the cursor', () async {
    final h = await TestHarness.create();
    h.http.onJson('GET', '/search', 200, {
      'items': [
        {'id': 't1', 'tag': 'dart', 'videosCount': 3},
      ],
      'nextCursor': 'c2',
    });
    final repo = h.container().read(searchRepositoryProvider);
    final page = await repo.page(
      'dart',
      SearchType.hashtags,
      const SearchFilters(),
    );
    expect(page.nextCursor, 'c2');
    expect(page.items, hasLength(1));
    final request = h.http.requestsTo('GET', '/search').single;
    expect(request.queryParameters['type'], 'hashtags');
    expect(request.queryParameters['q'], 'dart');
  });
}
