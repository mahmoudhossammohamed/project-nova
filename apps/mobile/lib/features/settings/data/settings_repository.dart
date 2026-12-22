import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/features/settings/domain/settings_models.dart';
import 'package:nova_app/shared/models/reauth.dart';
import 'package:nova_app/shared/models/settings_view.dart';

/// Settings, security, notification preferences, export, verification
/// (contract §3.2, §3.8, §3.11).
class SettingsRepository {
  /// Creates the repository.
  SettingsRepository(this._api);

  final ApiClient _api;

  /// `GET /me/settings`.
  Future<SettingsView> settings() async =>
      parseJson(await _api.get('/me/settings'), SettingsView.fromJson);

  /// `PATCH /me/settings` – only the keys in [patch].
  Future<SettingsView> updateSettings(Map<String, Object?> patch) async =>
      parseJson(
        await _api.patch('/me/settings', data: patch),
        SettingsView.fromJson,
      );

  /// `POST /auth/change-password`.
  Future<void> changePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    await _api.post(
      '/auth/change-password',
      data: {'currentPassword': currentPassword, 'newPassword': newPassword},
    );
  }

  /// `POST /me/email/change`. [password] may be empty for accounts without
  /// one (social sign-in); [secondFactor] is needed with two-step verification.
  Future<void> changeEmail({
    required String newEmail,
    String? password,
    SecondFactor? secondFactor,
    String? emailCode,
  }) async {
    await _api.post(
      '/me/email/change',
      data: {
        'newEmail': newEmail,
        ...Reauth(
          password: password,
          secondFactor: secondFactor,
          emailCode: emailCode,
        ).toJson(),
      },
    );
  }

  /// `GET /auth/sessions`.
  Future<List<SessionView>> sessions() async {
    final body = await _api.get('/auth/sessions');
    return [
      for (final e in asJsonList(body is Map ? body['items'] : body))
        SessionView.fromJson(e),
    ];
  }

  /// `DELETE /auth/sessions/:id`.
  Future<void> revokeSession(String id) async {
    await _api.delete('/auth/sessions/$id');
  }

  /// `GET /me/notification-preferences`.
  Future<NotificationPrefs> notificationPrefs() async =>
      NotificationPrefs.fromJson(
        asJsonObject(await _api.get('/me/notification-preferences')),
      );

  /// `PATCH /me/notification-preferences`.
  Future<NotificationPrefs> updateNotificationPrefs(
    NotificationPrefs prefs,
  ) async => NotificationPrefs.fromJson(
    asJsonObject(
      await _api.patch('/me/notification-preferences', data: prefs.toJson()),
    ),
  );

  /// `GET /me/data-export` – the raw JSON document.
  Future<Object?> dataExport() => _api.get('/me/data-export');

  /// `GET /me/verification`: account type, levels and the latest request.
  Future<VerificationOverview> verificationOverview() async {
    final body = await _api.get('/me/verification');
    if (body == null) return const VerificationOverview();
    return VerificationOverview.fromJson(asJsonObject(body));
  }

  /// The latest request; `null` when none exists yet.
  Future<VerificationStatus?> verification() async =>
      (await verificationOverview()).request;

  /// `POST /me/verification/:id/appeal`: appeals a rejected request once
  /// ([statement] is 10–1000 characters).
  Future<void> appealVerification({
    required String id,
    required String statement,
  }) async {
    await _api.post(
      '/me/verification/${Uri.encodeComponent(id)}/appeal',
      data: {'statement': statement.trim()},
    );
  }

  /// `POST /me/verification`.
  Future<VerificationStatus> requestVerification({
    required String fullName,
    required String statement,
    String? category,
    List<String> links = const [],
  }) async => VerificationStatus.fromJson(
    asJsonObject(
      await _api.post(
        '/me/verification',
        data: {
          'fullName': fullName,
          'statement': statement,
          'category': ?category,
          'links': links,
          'documentUploadIds': const <String>[],
        },
      ),
    ),
  );
}

/// The settings repository (override in tests).
final settingsRepositoryProvider = Provider<SettingsRepository>(
  (ref) => SettingsRepository(ref.watch(apiClientProvider)),
);
