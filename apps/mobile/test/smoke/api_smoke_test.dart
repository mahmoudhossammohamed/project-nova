import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/config/app_config.dart';
import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/network/token_manager.dart';
import 'package:nova_app/core/storage/app_preferences.dart';
import 'package:nova_app/core/storage/token_store.dart';
import 'package:nova_app/features/auth/auth_providers.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/runtime_config/runtime_config_providers.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Optional end-to-end smoke check of the **real** data layer against a running
/// API (no fakes). Skipped unless `NOVA_SMOKE_API_URL` is defined:
///
/// ```bash
/// flutter test test/smoke --dart-define=NOVA_SMOKE_API_URL=http://localhost:3000
/// ```
///
/// It registers a throw-away account (unique e-mail/username per run) and
/// leaves it scheduled for deletion. Use a development database only.
const _apiUrl = String.fromEnvironment('NOVA_SMOKE_API_URL');

void main() {
  setUpAll(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    // flutter_test blocks real sockets by default.
    HttpOverrides.global = null;
  });

  final stamp = DateTime.now().millisecondsSinceEpoch.toRadixString(36);
  final email = 'smoke.$stamp@example.com';
  final username = 'smoke_$stamp';
  const password = 'Smoke-test-pass-1';

  late ProviderContainer container;
  late TokenManager tokens;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    container = ProviderContainer(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(
          await SharedPreferences.getInstance(),
        ),
        tokenStoreProvider.overrideWithValue(InMemoryTokenStore()),
        appConfigProvider.overrideWithValue(
          const AppConfig(
            apiBaseUrl: _apiUrl,
            wsUrl: _apiUrl,
            appName: 'smoke',
            privacyPolicyUrl: 'https://example.com/privacy',
            termsOfServiceUrl: 'https://example.com/terms',
          ),
        ),
      ],
    );
    addTearDown(container.dispose);
    tokens = container.read(tokenManagerProvider);
  });

  test(
    'real API: config, registration, session, refresh, logout, deletion',
    () async {
      // GET /config (public)
      final config = await container
          .read(runtimeConfigRepositoryProvider)
          .fetch();
      expect(config.limits.maxVideoSeconds, greaterThan(0));

      final auth = container.read(authRepositoryProvider);

      // GET /auth/username-available
      expect((await auth.checkUsername(username)).available, isTrue);

      // Contract §1 validation envelope → per-field errors
      await expectLater(
        auth.register(
          email: 'not-an-email',
          username: username,
          password: password,
        ),
        throwsA(
          isA<ValidationFailure>().having(
            (f) => f.fieldErrors.keys,
            'fields',
            contains('email'),
          ),
        ),
      );

      // POST /auth/register → AuthResponse + stored tokens
      final registered = await auth.register(
        email: email,
        username: username,
        password: password,
        displayName: 'Smoke Test',
      );
      expect(registered.username, username);
      expect((await tokens.read())?.refreshToken, isNotEmpty);

      // Duplicate e-mail → EMAIL_TAKEN
      await expectLater(
        auth.register(
          email: email,
          username: '${username}_2',
          password: password,
        ),
        throwsA(
          isA<AppFailure>().having(
            (f) => f.code,
            'code',
            ApiErrorCode.emailTaken,
          ),
        ),
      );

      // GET /me → MeView
      final me = await auth.fetchMe();
      expect(me.id, registered.id);
      expect(me.counts.followers, 0);

      // A rejected access token triggers POST /auth/refresh (rotation) + retry
      final before = (await tokens.read())!;
      await tokens.save(
        TokenPair(accessToken: 'garbage', refreshToken: before.refreshToken),
      );
      expect((await auth.fetchMe()).id, me.id);
      final after = (await tokens.read())!;
      expect(after.refreshToken, isNot(before.refreshToken));

      // Wrong password → INVALID_CREDENTIALS; e-mail and username both log in
      await auth.logout();
      expect(await tokens.read(), isNull);
      await expectLater(
        auth.login(identifier: email, password: 'wrong-Password-1'),
        throwsA(
          isA<AppFailure>().having(
            (f) => f.code,
            'code',
            ApiErrorCode.invalidCredentials,
          ),
        ),
      );
      expect(
        (await auth.login(identifier: email, password: password)).id,
        me.id,
      );
      await auth.logout();
      expect(
        (await auth.login(identifier: username, password: password)).id,
        me.id,
      );

      // POST /auth/logout-all
      await auth.logoutAll();

      // POST /me/delete schedules deletion; logging in again cancels it
      await auth.login(identifier: username, password: password);
      final deletion = await auth.deleteAccount(password: password);
      expect(deletion.isAfter(DateTime.now()), isTrue);
      final back = await auth.login(identifier: username, password: password);
      expect(back.deletionScheduledAt, isNull);

      // The controller-level session restore works with the stored tokens
      final state = await container.read(authControllerProvider.future);
      expect(state.runtimeType.toString(), contains('Authenticated'));
      await auth.deleteAccount(password: password);
    },
    skip: _apiUrl.isEmpty
        ? 'set --dart-define=NOVA_SMOKE_API_URL=<api url> to run'
        : false,
  );
}
