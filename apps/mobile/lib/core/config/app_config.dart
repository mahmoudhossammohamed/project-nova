import 'package:flutter/foundation.dart';

/// Build-time environment configuration, injected with `--dart-define`.
///
/// | define                | default                                        |
/// | --------------------- | ---------------------------------------------- |
/// | `API_BASE_URL`        | `http://10.0.2.2:3000` (Android emulator) or `http://localhost:3000` (iOS simulator) |
/// | `WS_URL`              | same as `API_BASE_URL`                         |
/// | `APP_NAME`            | `PROJECT_NOVA`                                 |
/// | `APP_DEEP_LINK_SCHEME`| `nova`                                         |
/// | `PRIVACY_POLICY_URL`  | `https://example.com/privacy` (placeholder)    |
/// | `TERMS_OF_SERVICE_URL`| `https://example.com/terms` (placeholder)      |
///
/// Read it through `appConfigProvider`; tests build their own instance.
@immutable
class AppConfig {
  /// Creates a configuration explicitly (tests, previews).
  const AppConfig({
    required this.apiBaseUrl,
    required this.wsUrl,
    required this.appName,
    required this.privacyPolicyUrl,
    required this.termsOfServiceUrl,
    this.deepLinkScheme = 'nova',
  });

  /// Reads the `--dart-define` values, falling back to development defaults.
  factory AppConfig.fromEnvironment({TargetPlatform? platform}) {
    final apiBaseUrl = _trimTrailingSlash(
      _apiBaseUrlDefine.isNotEmpty
          ? _apiBaseUrlDefine
          : defaultApiBaseUrl(platform ?? defaultTargetPlatform),
    );
    return AppConfig(
      apiBaseUrl: apiBaseUrl,
      wsUrl: _wsUrlDefine.isNotEmpty
          ? _trimTrailingSlash(_wsUrlDefine)
          : apiBaseUrl,
      appName: _appNameDefine,
      privacyPolicyUrl: _privacyDefine,
      termsOfServiceUrl: _termsDefine,
      // The define may be overridden at build time even if it equals the default now.
      // ignore: avoid_redundant_argument_values
      deepLinkScheme: _schemeDefine,
    );
  }

  static const _apiBaseUrlDefine = String.fromEnvironment('API_BASE_URL');
  static const _wsUrlDefine = String.fromEnvironment('WS_URL');
  static const _appNameDefine = String.fromEnvironment(
    'APP_NAME',
    defaultValue: 'PROJECT_NOVA',
  );
  static const _schemeDefine = String.fromEnvironment(
    'APP_DEEP_LINK_SCHEME',
    defaultValue: 'nova',
  );
  static const _privacyDefine = String.fromEnvironment(
    'PRIVACY_POLICY_URL',
    defaultValue: 'https://example.com/privacy',
  );
  static const _termsDefine = String.fromEnvironment(
    'TERMS_OF_SERVICE_URL',
    defaultValue: 'https://example.com/terms',
  );

  /// Host-only API root, without `/api/v1` and without a trailing slash.
  final String apiBaseUrl;

  /// Socket.IO endpoint root (namespace `/realtime` is added by the socket layer).
  final String wsUrl;

  /// Product name shown in the UI (single source: `APP_NAME`).
  final String appName;

  /// Absolute URL of the privacy policy page.
  final String privacyPolicyUrl;

  /// Absolute URL of the terms of service page.
  final String termsOfServiceUrl;

  /// Custom URL scheme for deep links (`nova://u/<username>`).
  final String deepLinkScheme;

  /// Versioned REST root every request is made against.
  String get apiUrl => '$apiBaseUrl/api/v1';

  /// Development default: the Android emulator reaches the host through
  /// `10.0.2.2`; the iOS simulator shares the host network (`localhost`).
  static String defaultApiBaseUrl(TargetPlatform platform) =>
      platform == TargetPlatform.iOS
      ? 'http://localhost:3000'
      : 'http://10.0.2.2:3000';

  /// Returns a copy with the given overrides (handy in tests).
  AppConfig copyWith({
    String? apiBaseUrl,
    String? wsUrl,
    String? appName,
    String? privacyPolicyUrl,
    String? termsOfServiceUrl,
    String? deepLinkScheme,
  }) => AppConfig(
    apiBaseUrl: apiBaseUrl ?? this.apiBaseUrl,
    wsUrl: wsUrl ?? this.wsUrl,
    appName: appName ?? this.appName,
    privacyPolicyUrl: privacyPolicyUrl ?? this.privacyPolicyUrl,
    termsOfServiceUrl: termsOfServiceUrl ?? this.termsOfServiceUrl,
    deepLinkScheme: deepLinkScheme ?? this.deepLinkScheme,
  );

  static String _trimTrailingSlash(String value) =>
      value.endsWith('/') ? value.substring(0, value.length - 1) : value;
}
