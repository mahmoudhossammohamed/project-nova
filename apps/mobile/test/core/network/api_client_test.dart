import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/token_manager.dart';
import 'package:nova_app/core/storage/token_store.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

void main() {
  late FakeHttpAdapter http;
  late InMemoryTokenStore store;
  late TokenManager tokens;
  late ApiClient api;
  late ApiClient refreshClient;
  late List<String> logs;

  ApiClient buildClient({bool logging = false}) => ApiClient(
    config: testConfig,
    tokens: tokens,
    languageCode: () => 'ar',
    adapter: http,
    enableLogging: logging,
    logSink: logs.add,
  );

  setUp(() {
    // Transport-level tests use made-up paths and empty bodies on purpose.
    http = FakeHttpAdapter()..contractCheck = false;
    logs = [];
    store = InMemoryTokenStore(seededTokens);
    refreshClient = ApiClient.withoutSession(
      config: testConfig,
      languageCode: () => 'ar',
      adapter: http,
      enableLogging: false,
    );
    tokens = TokenManager(
      store,
      refresher: (refreshToken) async {
        final json = await refreshClient.post(
          '/auth/refresh',
          data: {'refreshToken': refreshToken},
          authenticated: false,
        );
        return TokenPair.fromApiJson(asJsonObject(json));
      },
    );
    api = buildClient();
    addTearDown(tokens.dispose);
  });

  /// Answers 401 unless the request carries the rotated access token.
  FakeResponse needsFreshToken(RequestOptions o) =>
      o.headers['Authorization'] == 'Bearer access-1'
      ? FakeResponse.json(200, {'ok': o.path})
      : FakeResponse.apiError(401, ApiErrorCode.unauthorized);

  group('request decoration', () {
    test('sends bearer, Accept-Language and a unique x-request-id', () async {
      http.onJson('GET', '/me', 200, {'ok': true});
      await api.get('/me');
      await api.get('/me');

      final [first, second] = http.requests;
      expect(first.headers['Authorization'], 'Bearer access-0');
      expect(first.headers['Accept-Language'], 'ar');
      expect(first.headers['x-request-id'], isA<String>());
      expect(
        first.headers['x-request-id'],
        isNot(second.headers['x-request-id']),
      );
      expect(first.uri.toString(), 'http://api.test/api/v1/me');
    });

    test('public calls carry no Authorization header', () async {
      http.onJson('POST', '/auth/login', 200, authResponseJson());
      await api.post('/auth/login', data: {}, authenticated: false);
      expect(http.requests.single.headers.containsKey('Authorization'), false);
    });

    test('returns null for 204 responses', () async {
      http.onJson('POST', '/auth/logout-all', 204);
      expect(await api.post('/auth/logout-all'), isNull);
    });
  });

  group('refresh on 401', () {
    test(
      'concurrent 401s share ONE refresh call and are all retried once',
      () async {
        final refreshGate = Completer<void>();
        http
          ..on('GET', '/a', needsFreshToken)
          ..on('GET', '/b', needsFreshToken)
          ..on('GET', '/c', needsFreshToken)
          ..on('POST', '/auth/refresh', (_) async {
            await refreshGate.future;
            return FakeResponse.json(200, tokensJson());
          });

        final results = Future.wait([
          api.get('/a'),
          api.get('/b'),
          api.get('/c'),
        ]);
        // Let all three hit the 401 before the single refresh completes
        // (polled, not slept: a fixed delay is flaky on a loaded machine).
        while (http.requestsTo('POST', '/auth/refresh').isEmpty ||
            [
                  for (final p in ['/a', '/b', '/c'])
                    ...http.requestsTo('GET', p),
                ].length <
                3) {
          await Future<void>.delayed(const Duration(milliseconds: 1));
        }
        await Future<void>.delayed(const Duration(milliseconds: 20));
        expect(http.requestsTo('POST', '/auth/refresh'), hasLength(1));
        refreshGate.complete();

        expect(await results, [
          {'ok': '/a'},
          {'ok': '/b'},
          {'ok': '/c'},
        ]);
        expect(http.requestsTo('POST', '/auth/refresh'), hasLength(1));
        for (final path in ['/a', '/b', '/c']) {
          expect(http.requestsTo('GET', path), hasLength(2), reason: path);
        }
        // The rotated pair is persisted; the old refresh token was sent once.
        expect((await store.read())?.refreshToken, 'refresh-1');
        expect(http.requestsTo('POST', '/auth/refresh').single.data, {
          'refreshToken': 'refresh-0',
        });
      },
    );

    test(
      'a request that still gets 401 after the retry fails (no loop)',
      () async {
        http
          ..onJson('GET', '/forbidden-forever', 401, {
            'statusCode': 401,
            'code': ApiErrorCode.unauthorized,
            'message': 'no',
          })
          ..onJson('POST', '/auth/refresh', 200, tokensJson());

        await expectLater(
          api.get('/forbidden-forever'),
          throwsA(isA<UnauthorizedFailure>()),
        );
        expect(http.requestsTo('GET', '/forbidden-forever'), hasLength(2));
        expect(http.requestsTo('POST', '/auth/refresh'), hasLength(1));
      },
    );

    test('a rejected refresh token ends the session', () async {
      http
        ..onJson('GET', '/me', 401, {
          'statusCode': 401,
          'code': ApiErrorCode.tokenExpired,
          'message': 'expired',
        })
        ..on(
          'POST',
          '/auth/refresh',
          (_) => FakeResponse.apiError(401, ApiErrorCode.refreshTokenReused),
        );
      final events = <SessionEvent>[];
      final sub = tokens.events.listen(events.add);
      addTearDown(sub.cancel);

      await expectLater(
        api.get('/me'),
        throwsA(
          isA<UnauthorizedFailure>().having(
            (f) => f.sessionExpired,
            'sessionExpired',
            isTrue,
          ),
        ),
      );
      await Future<void>.delayed(Duration.zero);

      expect(await store.read(), isNull, reason: 'tokens wiped');
      expect(events, [SessionEvent.expired]);
    });

    test('offline during refresh keeps the session', () async {
      http
        ..onJson('GET', '/me', 401, {
          'statusCode': 401,
          'code': ApiErrorCode.tokenExpired,
          'message': 'expired',
        })
        ..on('POST', '/auth/refresh', (_) => FakeResponse.offline());
      final events = <SessionEvent>[];
      final sub = tokens.events.listen(events.add);
      addTearDown(sub.cancel);

      await expectLater(api.get('/me'), throwsA(isA<OfflineFailure>()));
      await Future<void>.delayed(Duration.zero);

      expect(await store.read(), seededTokens);
      expect(events, isEmpty);
    });

    test('a 5xx during refresh keeps the session', () async {
      http
        ..onJson('GET', '/me', 401, {'code': ApiErrorCode.tokenExpired})
        ..on('POST', '/auth/refresh', (_) => FakeResponse.apiError(503, 'X'));

      await expectLater(api.get('/me'), throwsA(isA<ServerFailure>()));
      expect(await store.read(), seededTokens);
    });

    test('INVALID_CREDENTIALS never triggers a refresh', () async {
      http.on(
        'POST',
        '/auth/login',
        (_) => FakeResponse.apiError(401, ApiErrorCode.invalidCredentials),
      );
      await expectLater(
        api.post('/auth/login', data: {}),
        throwsA(
          isA<UnauthorizedFailure>().having(
            (f) => f.code,
            'code',
            ApiErrorCode.invalidCredentials,
          ),
        ),
      );
      expect(http.requestsTo('POST', '/auth/refresh'), isEmpty);
    });

    test('public endpoints never refresh', () async {
      http.on(
        'GET',
        '/config',
        (_) => FakeResponse.apiError(401, ApiErrorCode.unauthorized),
      );
      await expectLater(
        api.get('/config', authenticated: false),
        throwsA(isA<UnauthorizedFailure>()),
      );
      expect(http.requestsTo('POST', '/auth/refresh'), isEmpty);
    });
  });

  group('error mapping', () {
    Future<AppFailure> failureOf(Future<Object?> call) async {
      try {
        await call;
      } on AppFailure catch (failure) {
        return failure;
      }
      fail('expected an AppFailure');
    }

    test('no connection ⇒ OfflineFailure', () async {
      http.on('GET', '/x', (_) => FakeResponse.offline());
      expect(await failureOf(api.get('/x')), isA<OfflineFailure>());
    });

    test('timeouts ⇒ TimeoutFailure', () async {
      http.on(
        'GET',
        '/x',
        (o) => FakeResponse.fail(
          DioException.receiveTimeout(
            timeout: const Duration(seconds: 1),
            requestOptions: o,
          ),
        ),
      );
      expect(await failureOf(api.get('/x')), isA<TimeoutFailure>());
    });

    test('validation envelope ⇒ per-field errors and request id', () async {
      http.on(
        'POST',
        '/auth/register',
        (_) => FakeResponse.apiError(
          400,
          ApiErrorCode.validationFailed,
          details: [
            {'field': 'email', 'message': 'email must be an email'},
            {'field': 'password', 'message': 'too short'},
            {'field': 'password', 'message': 'needs a digit'},
          ],
        ),
      );
      final failure = await failureOf(
        api.post('/auth/register', data: {}, authenticated: false),
      );
      expect(failure, isA<ValidationFailure>());
      failure as ValidationFailure;
      expect(failure.errorFor('email'), 'email must be an email');
      expect(failure.fieldErrors['password'], ['too short', 'needs a digit']);
      expect(failure.requestId, 'req-test');
    });

    test(
      '403 suspended/banned ⇒ ForbiddenFailure + restricted event',
      () async {
        http.on(
          'GET',
          '/x',
          (_) => FakeResponse.apiError(403, ApiErrorCode.accountSuspended),
        );
        final events = <SessionEvent>[];
        final sub = tokens.events.listen(events.add);
        addTearDown(sub.cancel);

        final failure = await failureOf(api.get('/x'));
        await Future<void>.delayed(Duration.zero);

        expect(failure, isA<ForbiddenFailure>());
        expect(failure.code, ApiErrorCode.accountSuspended);
        expect(events, [SessionEvent.restricted]);
        expect(await store.read(), seededTokens, reason: 'session is kept');
      },
    );

    test('404 / 409 / 429 / 5xx map to their failures', () async {
      http
        ..on('GET', '/nf', (_) => FakeResponse.apiError(404, 'NOT_FOUND'))
        ..on('GET', '/dup', (_) => FakeResponse.apiError(409, 'EMAIL_TAKEN'))
        ..on(
          'GET',
          '/slow',
          (_) => FakeResponse.apiError(
            429,
            ApiErrorCode.rateLimited,
            headers: {
              'retry-after': ['30'],
            },
          ),
        )
        ..on(
          'GET',
          '/boom',
          (_) => FakeResponse.apiError(500, 'INTERNAL_ERROR'),
        );

      expect(await failureOf(api.get('/nf')), isA<NotFoundFailure>());
      final conflict = await failureOf(api.get('/dup'));
      expect(conflict, isA<ConflictFailure>());
      expect(conflict.code, ApiErrorCode.emailTaken);
      final limited = await failureOf(api.get('/slow'));
      expect(
        limited,
        isA<RateLimitedFailure>().having(
          (f) => f.retryAfter,
          'retryAfter',
          const Duration(seconds: 30),
        ),
      );
      expect(
        await failureOf(api.get('/boom')),
        isA<ServerFailure>().having((f) => f.statusCode, 'status', 500),
      );
    });

    test('a non-JSON error body still maps by status', () async {
      http.on(
        'GET',
        '/gw',
        (_) => FakeResponse.json(502, '<html>Bad gateway</html>'),
      );
      expect(await failureOf(api.get('/gw')), isA<ServerFailure>());
    });
  });

  group('logging', () {
    test('logs method/path/status but never tokens or bodies', () async {
      api = buildClient(logging: true);
      http.onJson('POST', '/auth/login', 200, authResponseJson());
      await api.post(
        '/auth/login',
        data: {'identifier': 'ada', 'password': 'hunter2-hunter2'},
        query: {'token': 'query-secret'},
      );
      final all = logs.join('\n');
      expect(all, contains('POST'));
      expect(all, contains('/auth/login'));
      for (final secret in [
        'hunter2',
        'access-0',
        'access-1',
        'query-secret',
      ]) {
        expect(all, isNot(contains(secret)));
      }
    });
  });
}
