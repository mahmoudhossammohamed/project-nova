import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/features/runtime_config/domain/runtime_config.dart';

/// Fetches `GET /config` (public).
class RuntimeConfigRepository {
  /// Creates the repository.
  RuntimeConfigRepository(this._api);

  final ApiClient _api;

  /// Throws an `AppFailure` when the request fails.
  Future<RuntimeConfig> fetch() async => parseJson(
    await _api.get('/config', authenticated: false),
    RuntimeConfig.fromJson,
  );
}
