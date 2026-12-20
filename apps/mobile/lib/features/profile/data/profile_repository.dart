import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/features/profile/domain/profile_models.dart';
import 'package:nova_app/shared/models/project_models.dart';

/// Profile endpoints of API contract §3.2–3.3.
class ProfileRepository {
  /// Creates the repository.
  ProfileRepository(this._api);

  final ApiClient _api;

  /// `GET /users/:idOrUsername`.
  Future<ProfileView> profile(String idOrUsername) async => parseJson(
    await _api.get('/users/${Uri.encodeComponent(idOrUsername)}'),
    ProfileView.fromJson,
  );

  /// `GET /users/:id/portfolio`.
  Future<PortfolioView> portfolio(String userId) async => parseJson(
    await _api.get('/users/$userId/portfolio'),
    PortfolioView.fromJson,
  );

  /// `PATCH /me/profile` – only the keys of [fields] are changed.
  Future<void> updateProfile(Map<String, Object?> fields) async {
    await _api.patch('/me/profile', data: fields);
  }

  /// `PATCH /me/username`.
  Future<void> changeUsername(String username) async {
    await _api.patch('/me/username', data: {'username': username});
  }

  /// `PUT /me/avatar` with an uploaded image.
  Future<void> setAvatar(String uploadId) async {
    await _api.put('/me/avatar', data: {'uploadId': uploadId});
  }

  /// `DELETE /me/avatar`.
  Future<void> removeAvatar() async {
    await _api.delete('/me/avatar');
  }

  /// `PUT /me/cover` with an uploaded image.
  Future<void> setCover(String uploadId) async {
    await _api.put('/me/cover', data: {'uploadId': uploadId});
  }

  /// `DELETE /me/cover`.
  Future<void> removeCover() async {
    await _api.delete('/me/cover');
  }

  /// `PATCH /me/privacy`.
  Future<void> setPrivate({required bool isPrivate}) async {
    await _api.patch('/me/privacy', data: {'isPrivate': isPrivate});
  }
}

/// The profile repository (override in tests).
final profileRepositoryProvider = Provider<ProfileRepository>(
  (ref) => ProfileRepository(ref.watch(apiClientProvider)),
);
