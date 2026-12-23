import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/connectivity/connectivity_service.dart';
import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/features/auth/domain/entities/auth_state.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/push/push_service.dart';
import 'package:nova_app/shared/models/me_view.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

void main() {
  Future<AuthState> settle(ProviderContainer c) async {
    await c.read(authControllerProvider.future);
    return c.read(authStateProvider);
  }

  group('session restore', () {
    test('no stored tokens ⇒ unauthenticated, no network call', () async {
      final h = await TestHarness.create();
      final c = h.container();
      expect(c.read(authStateProvider), isA<AuthUnknown>());
      expect(await settle(c), const AuthUnauthenticated());
      expect(h.http.requests, isEmpty);
    });

    test('stored tokens ⇒ GET /me ⇒ authenticated', () async {
      final h = await TestHarness.create(tokens: seededTokens);
      signedInRoutes(h);
      final c = h.container();
      final state = await settle(c);
      expect(state, isA<AuthAuthenticated>());
      expect(c.read(currentUserProvider)?.username, 'ada');
    });

    test('a dead session (401 + refresh rejected) is wiped', () async {
      final h = await TestHarness.create(tokens: seededTokens);
      h.http
        ..on(
          'GET',
          '/me',
          (_) => FakeResponse.apiError(401, ApiErrorCode.tokenExpired),
        )
        ..on(
          'POST',
          '/auth/refresh',
          (_) => FakeResponse.apiError(401, ApiErrorCode.tokenInvalid),
        );
      final c = h.container();
      expect(await settle(c), isA<AuthUnauthenticated>());
      expect(await h.tokenStore.read(), isNull);
    });

    test('offline at startup keeps the tokens and surfaces an error', () async {
      final h = await TestHarness.create(tokens: seededTokens);
      h.http.on('GET', '/me', (_) => FakeResponse.offline());
      final c = h.container();
      await expectLater(
        c.read(authControllerProvider.future),
        throwsA(isA<OfflineFailure>()),
      );
      expect(c.read(authStateProvider), isA<AuthUnknown>());
      expect(await h.tokenStore.read(), seededTokens);

      // Retry once the network is back.
      signedInRoutes(h);
      c.invalidate(authControllerProvider);
      expect(await settle(c), isA<AuthAuthenticated>());
    });
  });

  group('login / register', () {
    test('login stores the tokens and authenticates', () async {
      final h = await TestHarness.create();
      h.http.onJson('POST', '/auth/login', 200, authResponseJson());
      final c = h.container();
      await settle(c);

      await c
          .read(authControllerProvider.notifier)
          .login(identifier: '  ada ', password: 'secret-pass-1');

      expect(c.read(authStateProvider), isA<AuthAuthenticated>());
      final body = h.http.requestsTo('POST', '/auth/login').single.data;
      expect(body, {'identifier': 'ada', 'password': 'secret-pass-1'});
      expect((await h.tokenStore.read())?.accessToken, 'access-1');
    });

    test('a failed login throws and leaves the state untouched', () async {
      final h = await TestHarness.create();
      h.http.on(
        'POST',
        '/auth/login',
        (_) => FakeResponse.apiError(401, ApiErrorCode.invalidCredentials),
      );
      final c = h.container();
      await settle(c);

      await expectLater(
        c
            .read(authControllerProvider.notifier)
            .login(identifier: 'ada', password: 'wrong-wrong'),
        throwsA(isA<UnauthorizedFailure>()),
      );
      expect(c.read(authStateProvider), const AuthUnauthenticated());
      expect(await h.tokenStore.read(), isNull);
    });

    test('register normalises email/username and drops a blank name', () async {
      final h = await TestHarness.create();
      h.http.onJson('POST', '/auth/register', 201, authResponseJson());
      final c = h.container();
      await settle(c);

      await c
          .read(authControllerProvider.notifier)
          .register(
            email: ' Ada@Example.COM ',
            username: 'Ada_L',
            password: 'secret-pass-1',
            displayName: '   ',
          );

      expect(h.http.requestsTo('POST', '/auth/register').single.data, {
        'email': 'ada@example.com',
        'username': 'ada_l',
        'password': 'secret-pass-1',
      });
      expect(c.read(authStateProvider), isA<AuthAuthenticated>());
    });
  });

  group('sign-out paths', () {
    Future<(TestHarness, ProviderContainer)> signedIn() async {
      final h = await TestHarness.create(tokens: seededTokens);
      signedInRoutes(h);
      final c = h.container();
      await settle(c);
      return (h, c);
    }

    test('logout revokes the refresh token and wipes the session', () async {
      final (h, c) = await signedIn();
      h.http.onJson('POST', '/auth/logout', 204);
      await c.read(authControllerProvider.notifier).logout();
      expect(c.read(authStateProvider), const AuthUnauthenticated());
      expect(await h.tokenStore.read(), isNull);
      expect(h.http.requestsTo('POST', '/auth/logout').single.data, {
        'refreshToken': 'refresh-0',
      });
    });

    test(
      'logout unregisters the push token before revoking the session',
      () async {
        final h = await TestHarness.create(tokens: seededTokens);
        h.http
          ..onJson('DELETE', '/me/devices/tok%2F1', 204)
          ..onJson('POST', '/auth/logout', 204);
        final container = ProviderContainer(
          retry: (_, _) => null,
          overrides: [
            ...h.overrides,
            pushServiceProvider.overrideWithValue(_FakePush('tok/1')),
          ],
        );
        addTearDown(container.dispose);
        signedInRoutes(h);
        await settle(container);
        await container.read(authControllerProvider.notifier).logout();
        final paths = h.http.requests
            .map((r) => '${r.method} ${r.path}')
            .toList();
        expect(
          paths.indexWhere((p) => p.startsWith('DELETE /me/devices')),
          isNonNegative,
        );
        expect(
          paths.indexWhere((p) => p.startsWith('DELETE /me/devices')),
          lessThan(paths.indexWhere((p) => p.contains('/auth/logout'))),
        );
      },
    );

    test('logout always succeeds locally, even offline', () async {
      final (h, c) = await signedIn();
      h.http.on('POST', '/auth/logout', (_) => FakeResponse.offline());
      await c.read(authControllerProvider.notifier).logout();
      expect(c.read(authStateProvider), const AuthUnauthenticated());
      expect(await h.tokenStore.read(), isNull);
    });

    test('logout-all needs the server: offline keeps the session', () async {
      final (h, c) = await signedIn();
      h.http.on('POST', '/auth/logout-all', (_) => FakeResponse.offline());
      await expectLater(
        c.read(authControllerProvider.notifier).logoutAll(),
        throwsA(isA<OfflineFailure>()),
      );
      expect(c.read(authStateProvider), isA<AuthAuthenticated>());
      expect(await h.tokenStore.read(), seededTokens);

      h.http.on('POST', '/auth/logout-all', (_) => FakeResponse.json(204));
      await c.read(authControllerProvider.notifier).logoutAll();
      expect(c.read(authStateProvider), const AuthUnauthenticated());
      expect(await h.tokenStore.read(), isNull);
    });

    test('delete account signs out with the scheduled date', () async {
      final (h, c) = await signedIn();
      h.http.onJson('POST', '/me/delete', 200, {
        'deletionScheduledAt': '2025-02-01T00:00:00.000Z',
      });
      final date = await c
          .read(authControllerProvider.notifier)
          .deleteAccount(password: 'secret-pass-1');

      expect(date, DateTime.utc(2025, 2));
      expect(
        c.read(authStateProvider),
        AuthUnauthenticated(
          reason: SignedOutReason.deletionScheduled,
          deletionScheduledAt: DateTime.utc(2025, 2),
        ),
      );
      expect(await h.tokenStore.read(), isNull);
    });

    test('session expiry from the transport signs the user out', () async {
      final (h, c) = await signedIn();
      h.http
        ..on(
          'GET',
          '/me',
          (_) => FakeResponse.apiError(401, ApiErrorCode.tokenExpired),
        )
        ..on(
          'POST',
          '/auth/refresh',
          (_) => FakeResponse.apiError(401, ApiErrorCode.refreshTokenReused),
        );

      await expectLater(
        c.read(authControllerProvider.notifier).refreshMe(),
        throwsA(isA<UnauthorizedFailure>()),
      );
      await Future<void>.delayed(Duration.zero);

      expect(
        c.read(authStateProvider),
        const AuthUnauthenticated(reason: SignedOutReason.sessionExpired),
      );
    });

    test('a restricted account refreshes /me instead of signing out', () async {
      final (h, c) = await signedIn();
      h.http.on(
        'GET',
        '/me',
        (_) => FakeResponse.json(200, meJson(status: 'SUSPENDED')),
      );
      c.read(tokenManagerProvider).reportRestricted();
      await eventually(
        () => c.read(currentUserProvider)?.status == UserStatus.suspended,
      );

      expect(c.read(currentUserProvider)?.status, UserStatus.suspended);
      expect(c.read(authStateProvider), isA<AuthAuthenticated>());
    });
  });

  group('instant start', () {
    Future<(TestHarness, ProviderContainer)> savedSession({
      bool online = true,
    }) async {
      final h = await TestHarness.create(
        tokens: sessionOf('user-1'),
        online: online,
      );
      h.snapshots.documents['profile'] = savedDocument(
        'user-1',
        meJson(displayName: 'Saved Ada'),
      );
      // As in the app, where the router always watches the session.
      final c = h.container()..listen(authStateProvider, (_, _) {});
      return (h, c);
    }

    AuthAuthenticated authenticated(ProviderContainer c) =>
        c.read(authStateProvider) as AuthAuthenticated;

    test('slow network: opens before GET /me answers, then updates', () async {
      final (h, c) = await savedSession();
      final answer = Completer<void>();
      h.http.on('GET', '/me', (_) async {
        await answer.future;
        return FakeResponse.json(200, meJson(displayName: 'Fresh Ada'));
      });

      await settle(c); // would hang here if it waited for /me
      expect(authenticated(c).confirmed, isFalse);
      expect(c.read(currentUserProvider)?.name, 'Saved Ada');

      answer.complete();
      await eventually(() => authenticated(c).confirmed);
      expect(c.read(currentUserProvider)?.name, 'Fresh Ada');
      await eventually(
        () => h.snapshots.documents['profile']!.contains('Fresh Ada'),
      );

      // The next launch opens from what was just saved.
      final next = h.container()..listen(authStateProvider, (_, _) {});
      await settle(next);
      expect(authenticated(next).confirmed, isFalse);
      expect(next.read(currentUserProvider)?.name, 'Fresh Ada');
    });

    test('offline: stays open and asks again once back online', () async {
      final (h, c) = await savedSession(online: false);
      h.http.on('GET', '/me', (_) => FakeResponse.offline());
      await settle(c);
      await c.read(isOnlineProvider.future);
      await eventually(() => h.http.requestsTo('GET', '/me').isNotEmpty);
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(authenticated(c).confirmed, isFalse);
      expect(await h.tokenStore.read(), sessionOf('user-1'));

      h.http.onJson('GET', '/me', 200, meJson(displayName: 'Fresh Ada'));
      h.connectivity.setOnline(online: true);
      await eventually(() => authenticated(c).confirmed);
      expect(c.read(currentUserProvider)?.name, 'Fresh Ada');
    });

    test('a revoked session signs out and deletes the saved data', () async {
      final (h, c) = await savedSession();
      h.snapshots.documents['feed'] = savedDocument('user-1', {
        'items': [videoJson('v1')],
      });
      h.http
        ..on('GET', '/me', (_) => FakeResponse.apiError(401, 'UNAUTHORIZED'))
        ..on(
          'POST',
          '/auth/refresh',
          (_) => FakeResponse.apiError(401, ApiErrorCode.tokenInvalid),
        );
      await settle(c);
      await eventually(() => c.read(authStateProvider) is AuthUnauthenticated);
      expect(
        c.read(authStateProvider),
        const AuthUnauthenticated(reason: SignedOutReason.sessionExpired),
      );
      await eventually(() => h.snapshots.documents.isEmpty);
      expect(await h.tokenStore.read(), isNull);
    });

    test('a suspended account is blocked and its saved data deleted', () async {
      final (h, c) = await savedSession();
      h.http.onJson('GET', '/me', 200, meJson(status: 'SUSPENDED'));
      await settle(c);
      await eventually(() => authenticated(c).confirmed);
      expect(c.read(currentUserProvider)?.isRestricted, isTrue);
      await eventually(() => h.snapshots.documents.isEmpty);
    });

    test('a 403 ACCOUNT_BANNED blocks at once, before /me answers', () async {
      final (h, c) = await savedSession();
      final answer = Completer<void>();
      h.http
        ..on('GET', '/me', (_) async {
          await answer.future;
          return FakeResponse.json(200, meJson(status: 'BANNED'));
        })
        ..on(
          'GET',
          '/feed/for-you',
          (_) => FakeResponse.apiError(403, ApiErrorCode.accountBanned),
        );
      await settle(c);
      await expectLater(
        c.read(apiClientProvider).get('/feed/for-you'),
        throwsA(isA<ForbiddenFailure>()),
      );
      await eventually(
        () => c.read(currentUserProvider)?.status == UserStatus.banned,
      );
      expect(authenticated(c).confirmed, isFalse);
      await eventually(() => h.snapshots.documents.isEmpty);
      answer.complete();
      await eventually(() => authenticated(c).confirmed);
    });

    test('another account never sees the saved data; it is deleted', () async {
      final h = await TestHarness.create(tokens: sessionOf('user-2'));
      h.snapshots.documents
        ..['profile'] = savedDocument('user-1', meJson(displayName: 'Owner'))
        ..['feed'] = savedDocument('user-1', {
          'items': [videoJson('v1')],
        });
      h.http.onJson(
        'GET',
        '/me',
        200,
        meJson(id: 'user-2', displayName: 'Grace'),
      );
      final c = h.container();
      await settle(c);
      expect(authenticated(c).confirmed, isTrue); // nothing saved for user-2
      expect(c.read(currentUserProvider)?.name, 'Grace');
      await eventually(
        () => h.snapshots.documents['profile']?.contains('Grace') ?? false,
      );
      expect(h.snapshots.documents.keys, ['profile']);
    });

    test('sign-out deletes the data; the next account starts clean', () async {
      final (h, c) = await savedSession();
      h.http
        ..onJson('GET', '/me', 200, meJson())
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
      await settle(c);
      final auth = c.read(authControllerProvider.notifier);
      await auth.logout();
      await eventually(() => h.snapshots.documents.isEmpty);

      await auth.login(identifier: 'grace', password: 'secret-pass-1');
      await eventually(() => h.snapshots.documents.containsKey('profile'));
      expect(h.snapshots.documents['profile'], contains('"account":"user-2"'));
    });

    test('deleting the account deletes the saved data', () async {
      final (h, c) = await savedSession();
      h.http
        ..onJson('GET', '/me', 200, meJson())
        ..onJson('POST', '/me/delete', 200, {
          'deletionScheduledAt': '2025-02-01T00:00:00.000Z',
        });
      await settle(c);
      await c
          .read(authControllerProvider.notifier)
          .deleteAccount(password: 'secret-pass-1');
      await eventually(() => h.snapshots.documents.isEmpty);
    });

    test('a refresh finishing after sign-out cannot restore it', () async {
      final (h, c) = await savedSession();
      final refreshed = Completer<void>();
      h.http
        ..on(
          'GET',
          '/me',
          (_) => FakeResponse.apiError(401, ApiErrorCode.tokenExpired),
        )
        ..on('POST', '/auth/refresh', (_) async {
          await refreshed.future;
          return FakeResponse.json(
            200,
            tokensJson(access: fakeJwt('user-1', 'new'), refresh: 'new'),
          );
        })
        ..onJson('POST', '/auth/logout', 204);
      await settle(c);
      await eventually(
        () => h.http.requestsTo('POST', '/auth/refresh').isNotEmpty,
      );

      await c.read(authControllerProvider.notifier).logout();
      refreshed.complete();
      await Future<void>.delayed(const Duration(milliseconds: 50));

      expect(c.read(authStateProvider), const AuthUnauthenticated());
      expect(await h.tokenStore.read(), isNull);
      expect(h.snapshots.documents, isEmpty);
    });

    test('signed links are not saved; unreadable data is ignored', () async {
      final h = await TestHarness.create(tokens: sessionOf('user-1'));
      h.snapshots.documents['profile'] = 'not json';
      h.http.onJson('GET', '/me', 200, {
        ...meJson(),
        'profile': {
          'displayName': 'Ada',
          'avatarUrl': 'https://cdn.test/avatar.jpg?exp=1&sig=abc',
          'coverUrl': 'https://cdn.test/cover.jpg',
        },
      });
      final c = h.container();
      await settle(c);
      expect(authenticated(c).confirmed, isTrue); // waited for the server
      await eventually(
        () => h.snapshots.documents['profile']?.contains('cover.jpg') ?? false,
      );
      expect(h.snapshots.documents['profile'], isNot(contains('avatar.jpg')));
    });
  });
}

class _FakePush implements PushService {
  _FakePush(this._token);
  final String _token;
  @override
  bool get isSupported => true;
  @override
  Future<PushPermission> permission() async => PushPermission.granted;
  @override
  Future<PushPermission> requestPermission() async => PushPermission.granted;
  @override
  Future<String?> token() async => _token;
  @override
  Stream<String> get tokenRefreshes => const Stream.empty();
  @override
  Stream<String> get openedLocations => const Stream.empty();
}
