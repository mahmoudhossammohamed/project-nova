import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/token_manager.dart';
import 'package:nova_app/core/storage/token_store.dart';
import 'package:nova_app/features/auth/domain/entities/auth_models.dart';
import 'package:nova_app/features/security/domain/security_models.dart';
import 'package:nova_app/shared/models/me_view.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

/// Secrets must never reach logs, crash reports or URLs: the request log
/// carries method, path, status, latency and request id only, and the value
/// types that hold tokens/keys redact themselves in `toString`.
void main() {
  const secrets = [
    'access-0', // current access token
    'refresh-0', // current refresh token
    'access-1', // rotated tokens
    'refresh-1',
    'Bearer',
    'secret-pass-1', // password
    '123456', // mfaCode
    'rec-code-9999', // recoveryCode
    'id-token-value', // idToken
    'JBSWY3DPEHPK3PXP', // authenticator secret
  ];

  late FakeHttpAdapter http;
  late TokenManager tokens;
  late ApiClient api;
  late List<String> logs;

  setUp(() {
    http = FakeHttpAdapter();
    logs = [];
    final refreshClient = ApiClient.withoutSession(
      config: testConfig,
      languageCode: () => 'en',
      adapter: http,
      logSink: logs.add,
    );
    tokens = TokenManager(
      InMemoryTokenStore(seededTokens),
      refresher: (refreshToken) async => TokenPair.fromApiJson(
        asJsonObject(
          await refreshClient.post(
            '/auth/refresh',
            data: {'refreshToken': refreshToken},
            authenticated: false,
          ),
        ),
      ),
    );
    api = ApiClient(
      config: testConfig,
      tokens: tokens,
      languageCode: () => 'en',
      adapter: http,
      logSink: logs.add,
    );
    addTearDown(tokens.dispose);
  });

  void expectNoSecrets(Iterable<String> haystack, {String? reason}) {
    final text = haystack.join('\n');
    for (final secret in secrets) {
      expect(text, isNot(contains(secret)), reason: reason ?? secret);
    }
  }

  test(
    'the request log never contains headers, bodies or query strings',
    () async {
      http
        ..onJson('POST', '/auth/login', 200, authResponseJson())
        ..onJson('POST', '/auth/oauth/google', 200, authResponseJson())
        ..onJson('POST', '/auth/mfa/disable', 204)
        ..onJson('GET', '/me', 200, meJson())
        ..onJson('GET', '/auth/username-available', 200, {'available': true})
        ..on(
          'POST',
          '/auth/mfa/enable',
          (_) => FakeResponse.apiError(401, ApiErrorCode.mfaInvalid),
        );

      await api.post(
        '/auth/login',
        data: {
          'identifier': 'ada',
          'password': 'secret-pass-1',
          'mfaCode': '123456',
          'recoveryCode': 'rec-code-9999',
        },
        authenticated: false,
      );
      await api.post(
        '/auth/oauth/google',
        data: {'idToken': 'id-token-value', 'mfaCode': '123456'},
        authenticated: false,
      );
      await api.post(
        '/auth/mfa/disable',
        data: {'password': 'secret-pass-1', 'recoveryCode': 'rec-code-9999'},
      );
      await api.get(
        '/auth/username-available',
        query: {'username': 'access-0'},
        authenticated: false,
      );
      await expectLater(
        api.post('/auth/mfa/enable', data: {'code': '123456'}),
        throwsA(isA<UnauthorizedFailure>()),
      );

      expect(logs, isNotEmpty);
      expectNoSecrets(logs);
      // A caller that put a query string into the path is still not logged.
      logs.clear();
      await api.get('/auth/username-available?username=access-0');
      expectNoSecrets(logs);
      expect(logs.single, startsWith('GET /auth/username-available -> 200'));
    },
  );

  test('tokens travel in headers/bodies only, never in a URL', () async {
    http
      ..onSequence('GET', '/me', [
        (_) => FakeResponse.apiError(401, ApiErrorCode.tokenExpired),
        (_) => FakeResponse.json(200, meJson()),
      ])
      ..onJson('POST', '/auth/refresh', 200, tokensJson());

    await api.get('/me');

    // The refresh really happened (so the refresh token was on the wire)…
    final refresh = http.requestsTo('POST', '/auth/refresh').single;
    expect(refresh.data, {'refreshToken': 'refresh-0'});
    // …but no request URL ever carries a token or credentials.
    for (final request in http.requests) {
      final url = request.uri.toString();
      for (final secret in ['access-0', 'refresh-0', 'access-1', 'refresh-1']) {
        expect(url, isNot(contains(secret)));
      }
      expect(request.uri.hasQuery, isFalse);
    }
    expectNoSecrets(logs, reason: 'refresh flow');
  });

  test('value types holding secrets redact themselves', () {
    final authTokens = AuthTokens.fromJson(tokensJson());
    final response = AuthResponse(
      user: MeView.fromJson(meJson()),
      tokens: authTokens,
    );
    final setup = MfaSetup.fromJson({
      'secret': 'JBSWY3DPEHPK3PXP',
      'otpauthUri': 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP',
      'issuer': 'Nova',
      'accountName': 'ada',
    });

    expectNoSecrets([
      '$authTokens',
      '$response',
      '${authTokens.toTokenPair()}',
      '$seededTokens',
      '$setup',
    ]);
  });
}
