import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/features/auth/auth_providers.dart';
import 'package:nova_app/features/auth/data/datasources/auth_remote_data_source.dart';
import 'package:nova_app/features/auth/domain/entities/auth_state.dart';
import 'package:nova_app/features/auth/domain/entities/social_provider.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/shared/models/reauth.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

/// Social sign-in is data layer only for now (no Google/Apple SDK in the
/// app); these tests drive it against the fake transport.
void main() {
  late TestHarness h;
  late ProviderContainer c;

  setUp(() async {
    h = await TestHarness.create();
    c = h.container();
    await c.read(authControllerProvider.future);
  });

  AuthRemoteDataSource remote() => c.read(authRemoteDataSourceProvider);

  group('providers', () {
    test('lists the enabled providers and skips unknown ones', () async {
      h.http.onJson('GET', '/auth/oauth/providers', 200, {
        'providers': ['google', 'apple', 'oidc', 'myspace'],
      });
      expect(await c.read(authRepositoryProvider).oauthProviders(), [
        SocialProvider.google,
        SocialProvider.apple,
        SocialProvider.oidc,
      ]);
      // Public endpoint: no bearer token is sent.
      final request = h.http.requestsTo('GET', '/auth/oauth/providers').single;
      expect(request.headers.containsKey('Authorization'), isFalse);
    });

    test('a malformed body yields an empty list or a typed failure', () async {
      h.http.onJson('GET', '/auth/oauth/providers', 200, <String, Object?>{});
      expect(await remote().oauthProviders(), isEmpty);
      h.http.onJson('GET', '/auth/oauth/providers', 200, 'nope');
      await expectLater(
        remote().oauthProviders(),
        throwsA(isA<UnknownFailure>()),
      );
    });
  });

  group('sign-in with an ID token', () {
    test('posts to the provider path, stores the session', () async {
      h.http.onJson('POST', '/auth/oauth/apple', 200, authResponseJson());
      await c
          .read(authControllerProvider.notifier)
          .loginWithSocial(
            provider: SocialProvider.apple,
            idToken: 'id-token-value',
            nonce: 'raw-nonce',
          );

      expect(h.http.requestsTo('POST', '/auth/oauth/apple').single.data, {
        'idToken': 'id-token-value',
        'nonce': 'raw-nonce',
      });
      expect(c.read(authStateProvider), isA<AuthAuthenticated>());
      expect((await h.tokenStore.read())?.accessToken, 'access-1');
      // Tokens live in the secure store only.
      for (final key in h.prefs.getKeys()) {
        expect('${h.prefs.get(key)}', isNot(contains('access-1')));
      }
    });

    test('MFA_REQUIRED stores nothing; the retry sends the code', () async {
      h.http.onSequence('POST', '/auth/oauth/google', [
        (_) => FakeResponse.apiError(401, 'MFA_REQUIRED'),
        (_) => FakeResponse.json(200, authResponseJson()),
      ]);
      final controller = c.read(authControllerProvider.notifier);

      await expectLater(
        controller.loginWithSocial(
          provider: SocialProvider.google,
          idToken: 'id-token-value',
        ),
        throwsA(
          isA<UnauthorizedFailure>().having(
            (f) => f.isMfaRequired,
            'isMfaRequired',
            isTrue,
          ),
        ),
      );
      expect(await h.tokenStore.read(), isNull);
      expect(c.read(authStateProvider), const AuthUnauthenticated());

      await controller.loginWithSocial(
        provider: SocialProvider.google,
        idToken: 'id-token-value',
        secondFactor: SecondFactor.code('123456'),
      );
      expect(h.http.requestsTo('POST', '/auth/oauth/google').last.data, {
        'idToken': 'id-token-value',
        'mfaCode': '123456',
      });
      expect(c.read(authStateProvider), isA<AuthAuthenticated>());
    });

    test(
      'a rejected token and a disabled provider are typed failures',
      () async {
        h.http.on(
          'POST',
          '/auth/oauth/oidc',
          (_) => FakeResponse.apiError(401, 'OAUTH_TOKEN_INVALID'),
        );
        await expectLater(
          remote().oauthLogin(provider: SocialProvider.oidc, idToken: 'bad'),
          throwsA(
            isA<UnauthorizedFailure>().having(
              (f) => f.code,
              'code',
              'OAUTH_TOKEN_INVALID',
            ),
          ),
        );
        h.http.on(
          'POST',
          '/auth/oauth/apple',
          (_) => FakeResponse.apiError(404, 'FEATURE_DISABLED'),
        );
        await expectLater(
          remote().oauthLogin(provider: SocialProvider.apple, idToken: 'x'),
          throwsA(isA<NotFoundFailure>()),
        );
      },
    );

    test('the ID token never shows up in a failure or a token dump', () async {
      h.http.on(
        'POST',
        '/auth/oauth/google',
        (_) => FakeResponse.apiError(401, 'OAUTH_TOKEN_INVALID'),
      );
      try {
        await remote().oauthLogin(
          provider: SocialProvider.google,
          idToken: 'id-token-value',
        );
        fail('expected a failure');
      } on AppFailure catch (failure) {
        expect('$failure', isNot(contains('id-token-value')));
      }
    });
  });

  group('re-authentication payload', () {
    test('omits an empty password (social-only accounts)', () {
      expect(const Reauth().toJson(), isEmpty);
      expect(const Reauth(password: '').toJson(), isEmpty);
      expect(
        Reauth(
          password: '',
          secondFactor: SecondFactor.code(' 123456 '),
        ).toJson(),
        {'mfaCode': '123456'},
      );
      expect(const Reauth(password: 'pw').toJson(), {'password': 'pw'});
    });

    test('delete account sends only what applies', () async {
      await c.read(tokenManagerProvider).save(seededTokens);
      h.http.onJson('POST', '/me/delete', 200, {
        'deletionScheduledAt': '2025-02-01T00:00:00.000Z',
      });
      await remote().deleteAccount(
        reauth: Reauth(secondFactor: SecondFactor.recovery('abcd-1234')),
      );
      expect(h.http.requestsTo('POST', '/me/delete').single.data, {
        'recoveryCode': 'abcd-1234',
      });
    });
  });
}
