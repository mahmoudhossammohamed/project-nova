import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/config/app_config.dart';
import 'package:nova_app/core/config/package_info_provider.dart';
import 'package:nova_app/core/connectivity/connectivity_service.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/l10n/locale_controller.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/realtime/realtime_providers.dart';
import 'package:nova_app/core/storage/account_snapshot.dart';
import 'package:nova_app/core/storage/app_preferences.dart';
import 'package:nova_app/core/storage/snapshot_store.dart';
import 'package:nova_app/core/storage/token_store.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'fake_connectivity.dart';
import 'fake_http_adapter.dart';
import 'fake_realtime.dart';
import 'fixtures.dart';

/// Test configuration: no real network is ever touched.
const testConfig = AppConfig(
  apiBaseUrl: 'http://api.test',
  wsUrl: 'http://api.test',
  appName: 'NOVA TEST',
  privacyPolicyUrl: 'https://example.com/privacy',
  termsOfServiceUrl: 'https://example.com/terms',
);

/// Everything an integration-style test needs: fake transport, in-memory
/// token store, mocked preferences, controllable connectivity.
///
/// ```dart
/// final h = await TestHarness.create(tokens: seededTokens);
/// h.http.onJson('GET', '/me', 200, meJson());
/// await tester.pumpWidget(h.app(child: const ProfileScreen()));
/// ```
class TestHarness {
  TestHarness._(this.prefs, this.tokenStore);

  /// Creates a harness; [tokens] seeds a stored session, [preferences] the
  /// `SharedPreferences` values.
  static Future<TestHarness> create({
    TokenPair? tokens,
    Map<String, Object> preferences = const {},
    bool online = true,
    bool withDefaultRoutes = true,
  }) async {
    TestWidgetsFlutterBinding.ensureInitialized();
    SharedPreferences.setMockInitialValues(preferences);
    final harness = TestHarness._(
      await SharedPreferences.getInstance(),
      InMemoryTokenStore(tokens),
    );
    harness.connectivity.setOnline(online: online);
    if (withDefaultRoutes) {
      harness.http.onJson('GET', '/config', 200, {
        'features': {
          'stories': true,
          'verification': true,
          'registration': true,
        },
      });
    }
    return harness;
  }

  /// Fake transport.
  final FakeHttpAdapter http = FakeHttpAdapter();

  /// Fake connectivity.
  final FakeConnectivityService connectivity = FakeConnectivityService();

  /// Mock preferences.
  final SharedPreferences prefs;

  /// In-memory secure storage.
  final InMemoryTokenStore tokenStore;

  /// In-memory saved profile and feed.
  final InMemorySnapshotStore snapshots = InMemorySnapshotStore();

  /// Provider overrides wiring the fakes in.
  List<Override> get overrides => [
    sharedPreferencesProvider.overrideWithValue(prefs),
    tokenStoreProvider.overrideWithValue(tokenStore),
    snapshotStoreProvider.overrideWithValue(snapshots),
    appConfigProvider.overrideWithValue(testConfig),
    connectivityServiceProvider.overrideWithValue(connectivity),
    packageInfoProvider.overrideWith(
      (ref) async => PackageInfo(
        appName: 'Nova',
        packageName: 'com.example.nova',
        version: '1.2.3',
        buildNumber: '45',
      ),
    ),
    httpClientAdapterProvider.overrideWithValue(http),
    realtimeSocketFactoryProvider.overrideWithValue(
      ({required url, required token}) =>
          FakeRealtimeSocket(url: url, token: token),
    ),
  ];

  /// A container with the fakes, disposed with the test.
  ProviderContainer container() {
    final container = ProviderContainer(
      retry: (_, _) => null,
      overrides: overrides,
    );
    addTearDown(container.dispose);
    return container;
  }

  /// Wraps [child] in a `ProviderScope` + localised, themed `MaterialApp`.
  Widget app({
    required Widget child,
    Locale locale = const Locale('en'),
    Brightness brightness = Brightness.light,
    List<Override> extraOverrides = const [],
  }) => ProviderScope(
    retry: (_, _) => null,
    overrides: [...overrides, ...extraOverrides],
    child: wrap(child, locale: locale, brightness: brightness),
  );

  /// Dio helper for transport-level tests.
  Dio dio() =>
      Dio(BaseOptions(baseUrl: testConfig.apiUrl))..httpClientAdapter = http;
}

/// Localised + themed `MaterialApp` around [child] (no `ProviderScope`).
Widget wrap(
  Widget child, {
  Locale locale = const Locale('en'),
  Brightness brightness = Brightness.light,
}) => MaterialApp(
  locale: locale,
  supportedLocales: supportedLocales,
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  theme: brightness == Brightness.dark
      ? AppTheme.dark(locale.languageCode)
      : AppTheme.light(locale.languageCode),
  home: child,
);

/// Pumps [widget] inside a `Scaffold`-less app with a plain localisation
/// setup; for stateless design-system components.
Future<void> pumpWrapped(
  WidgetTester tester,
  Widget widget, {
  Locale locale = const Locale('en'),
  Brightness brightness = Brightness.light,
  Size? size,
}) async {
  if (size != null) {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
  }
  await tester.pumpWidget(
    ProviderScope(
      retry: (_, _) => null,
      child: wrap(
        Scaffold(body: Center(child: widget)),
        locale: locale,
        brightness: brightness,
      ),
    ),
  );
}

/// Seeds the session and `GET /me` so the app starts signed in.
void signedInRoutes(TestHarness harness, {Map<String, Object?>? me}) {
  harness.http.onJson('GET', '/me', 200, me ?? meJson());
  for (final kind in ['for-you', 'following', 'latest']) {
    harness.http.onJson('GET', '/feed/$kind', 200, {
      'items': <Object?>[],
      'nextCursor': null,
    });
  }
  harness.http
    ..onJson('GET', '/discover/overview', 200, <String, Object?>{
      'categories': <Object?>[],
      'trendingHashtags': <Object?>[],
      'popularCreators': <Object?>[],
      'trendingVideos': <Object?>[],
    })
    ..onJson('GET', '/users/ada', 200, profileJson());
}

/// `GET /users/:username` body for the default test user.
Map<String, Object?> profileJson({
  String displayName = 'Ada Lovelace',
  String username = 'ada',
}) => {
  'id': 'user-1',
  'username': username,
  'displayName': displayName,
  'bio': 'Analytical engines.',
  'followersCount': 1200,
  'followingCount': 34,
  'videosCount': 5,
  'likesReceived': 15300,
};

/// Records the haptic feedback requested while the test runs.
List<String> recordHaptics(WidgetTester tester) {
  final haptics = <String>[];
  final messenger = tester.binding.defaultBinaryMessenger;
  messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
    if (call.method == 'HapticFeedback.vibrate') {
      haptics.add('${call.arguments}');
    }
    return null;
  });
  addTearDown(
    () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
  );
  return haptics;
}

/// Polls [condition] until it holds (real time, 10 s cap) instead of sleeping
/// a fixed delay, which is flaky on a loaded machine.
Future<void> eventually(bool Function() condition) async {
  final deadline = DateTime.now().add(const Duration(seconds: 10));
  while (!condition()) {
    if (DateTime.now().isAfter(deadline)) {
      throw TimeoutException('condition never became true');
    }
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
}
