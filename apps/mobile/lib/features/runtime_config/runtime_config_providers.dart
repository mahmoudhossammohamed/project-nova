import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/features/runtime_config/data/runtime_config_repository.dart';
import 'package:nova_app/features/runtime_config/domain/runtime_config.dart';

/// The runtime-config repository.
final runtimeConfigRepositoryProvider = Provider<RuntimeConfigRepository>(
  (ref) => RuntimeConfigRepository(ref.watch(apiClientProvider)),
);

/// Loads the public config once at startup. A failure (offline, API down)
/// degrades to safe defaults instead of blocking the app; call
/// `ref.invalidate(runtimeConfigProvider)` to retry.
final runtimeConfigProvider = FutureProvider<RuntimeConfig>((ref) async {
  try {
    return await ref.watch(runtimeConfigRepositoryProvider).fetch();
  } on AppFailure {
    return const RuntimeConfig();
  }
});

/// Synchronous feature flags (safe defaults until the config arrives).
final featureFlagsProvider = Provider<FeatureFlags>(
  (ref) =>
      ref.watch(runtimeConfigProvider).valueOrNull?.features ??
      const FeatureFlags(),
);
