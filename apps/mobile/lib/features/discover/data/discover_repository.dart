import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/features/discover/domain/discover_models.dart';
import 'package:nova_app/shared/models/video_view.dart';

/// REST access to discovery endpoints (API contract §3.5).
class DiscoverRepository {
  /// Creates the repository.
  DiscoverRepository(this._api);

  final ApiClient _api;

  /// `GET /discover/overview`.
  Future<DiscoverOverview> overview() async => DiscoverOverview.fromJson(
    asJsonObject(await _api.get('/discover/overview')),
  );

  /// `GET /categories`.
  Future<List<CategoryView>> categories() async =>
      asJsonList(await _api.get('/categories', authenticated: false))
          .map(CategoryView.fromJson)
          .toList(growable: false);

  /// `GET /hashtags/:tag`.
  Future<HashtagView> hashtag(String tag) async => HashtagView.fromJson(
    asJsonObject(await _api.get('/hashtags/${Uri.encodeComponent(tag)}')),
  );
}

/// Discovery repository (override in tests).
final discoverRepositoryProvider = Provider<DiscoverRepository>(
  (ref) => DiscoverRepository(ref.watch(apiClientProvider)),
);
