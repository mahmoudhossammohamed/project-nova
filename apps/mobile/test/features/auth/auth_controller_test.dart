import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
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
