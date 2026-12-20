import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/shared/models/notification_view.dart';

/// Notifications REST API (`docs/api/API_CONTRACT.md` §3.8). Throws
/// `AppFailure`.
class NotificationsRepository {
  /// Creates the repository.
  NotificationsRepository(this._api);

  final ApiClient _api;

  /// `GET /notifications`.
  Future<CursorPage<NotificationView>> list({
    String? cursor,
    bool unreadOnly = false,
  }) async => CursorPage.fromJson(
    await _api.get(
      '/notifications',
      query: {
        'cursor': cursor,
        'limit': 30,
        if (unreadOnly) 'unreadOnly': true,
      },
    ),
    NotificationView.fromJson,
  );

  /// `GET /notifications/unread-count`.
  Future<int> unreadCount() async => parseJson(
    await _api.get('/notifications/unread-count'),
    (json) => (json['count'] as num?)?.toInt() ?? 0,
  );

  /// `POST /notifications/:id/read`.
  Future<void> markRead(String id) async {
    await _api.post('/notifications/${Uri.encodeComponent(id)}/read');
  }

  /// `POST /notifications/read-all`.
  Future<void> markAllRead() async {
    await _api.post('/notifications/read-all');
  }

  /// `DELETE /notifications/:id`.
  Future<void> delete(String id) async {
    await _api.delete('/notifications/${Uri.encodeComponent(id)}');
  }
}
