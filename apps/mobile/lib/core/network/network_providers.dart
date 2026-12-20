import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/config/app_config.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/locale_controller.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/token_manager.dart';
import 'package:nova_app/core/storage/token_store.dart';

/// Environment configuration (`--dart-define`). Override in tests.
final appConfigProvider = Provider<AppConfig>(
  (ref) => AppConfig.fromEnvironment(),
);

/// Where the session tokens are persisted (secure storage by default).
final tokenStoreProvider = Provider<TokenStore>((ref) => SecureTokenStore());

/// Transport override for tests: `null` (default) uses the real network.
/// Both API clients use it, so one fake adapter serves the whole app.
final httpClientAdapterProvider = Provider<HttpClientAdapter?>((ref) => null);

/// Token cache + single-flight refresh coordinator.
///
/// The refresh call goes through its own session-less client so that this
/// provider does not depend on [apiClientProvider] (which depends on it).
final tokenManagerProvider = Provider<TokenManager>((ref) {
  final refreshClient = ApiClient.withoutSession(
    config: ref.watch(appConfigProvider),
    languageCode: () => ref.read(effectiveLocaleProvider).languageCode,
    adapter: ref.watch(httpClientAdapterProvider),
  );
  final manager = TokenManager(
    ref.watch(tokenStoreProvider),
    refresher: (refreshToken) async {
      final json = await refreshClient.post(
        '/auth/refresh',
        data: {'refreshToken': refreshToken},
        authenticated: false,
      );
      try {
        return TokenPair.fromApiJson(asJsonObject(json));
      } on FormatException catch (error) {
        throw ServerFailure(
          message: 'Malformed refresh response: ${error.message}',
        );
      }
    },
  );
  ref.onDispose(manager.dispose);
  return manager;
});

/// The REST client used by every data source.
final apiClientProvider = Provider<ApiClient>(
  (ref) => ApiClient(
    config: ref.watch(appConfigProvider),
    tokens: ref.watch(tokenManagerProvider),
    languageCode: () => ref.read(effectiveLocaleProvider).languageCode,
    adapter: ref.watch(httpClientAdapterProvider),
  ),
);
