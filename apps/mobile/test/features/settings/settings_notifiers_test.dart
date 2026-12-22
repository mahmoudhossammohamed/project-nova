import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/features/settings/domain/settings_models.dart';
import 'package:nova_app/features/settings/presentation/screens/settings_sub_screens.dart';
import 'package:nova_app/features/settings/presentation/settings_providers.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/harness.dart';

void main() {
  group('SettingsNotifier', () {
    test('update is optimistic and adopts the server copy', () async {
      final h = await TestHarness.create();
      h.http.onJson('PATCH', '/me/settings', 200, {'dataSaver': true});
      final c = h.container();
      c.listen(settingsProvider, (_, _) {});
      final future = c.read(settingsProvider.notifier).update({
        'dataSaver': true,
      });
      expect(c.read(settingsProvider).dataSaver, isTrue);
      await future;
      expect(h.http.requestsTo('PATCH', '/me/settings').single.data, {
        'dataSaver': true,
      });
    });

    test('a failed update rolls back and rethrows', () async {
      final h = await TestHarness.create();
      h.http.on(
        'PATCH',
        '/me/settings',
        (_) => FakeResponse.apiError(500, 'INTERNAL'),
      );
      final c = h.container();
      c.listen(settingsProvider, (_, _) {});
      await expectLater(
        c.read(settingsProvider.notifier).update({'dataSaver': true}),
        throwsA(isA<AppFailure>()),
      );
      expect(c.read(settingsProvider).dataSaver, isFalse);
    });

    test('theme change persists locally even when the server fails', () async {
      final h = await TestHarness.create();
      h.http.on('PATCH', '/me/settings', (_) => FakeResponse.offline());
      final c = h.container();
      c.listen(settingsProvider, (_, _) {});
      await c.read(settingsProvider.notifier).setTheme(ThemeMode.dark);
      await Future<void>.delayed(Duration.zero);
      expect(h.prefs.getString('nova.pref.themeMode'), isNotNull);
    });
  });

  test('revoking a session rolls back when the request fails', () async {
    final h = await TestHarness.create();
    h.http
      ..onJson('GET', '/auth/sessions', 200, [
        {'id': 's1', 'deviceName': 'Pixel', 'isCurrent': true},
        {'id': 's2', 'deviceName': 'iPad', 'isCurrent': false},
      ])
      ..on(
        'DELETE',
        '/auth/sessions/s2',
        (_) => FakeResponse.apiError(500, 'INTERNAL'),
      );
    final c = h.container();
    c.listen(sessionsProvider, (_, _) {});
    final sessions = await c.read(sessionsProvider.future);
    await expectLater(
      c.read(sessionsProvider.notifier).revoke(sessions[1]),
      throwsA(isA<AppFailure>()),
    );
    expect(c.read(sessionsProvider).value, hasLength(2));
  });

  group('privacy screen', () {
    testWidgets('toggling a switch patches /me/settings', (tester) async {
      tester.view.physicalSize = const Size(400, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final h = await TestHarness.create();
      h.http.onJson('PATCH', '/me/settings', 200, {'allowDownloads': false});
      await tester.pumpWidget(h.app(child: const PrivacySettingsScreen()));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Allow downloads of my videos'));
      await tester.pumpAndSettle();
      expect(h.http.requestsTo('PATCH', '/me/settings').single.data, {
        'allowDownloads': false,
      });
    });
  });

  test('notification channel toggle rolls back on failure', () async {
    final h = await TestHarness.create();
    h.http
      ..onJson('GET', '/me/notification-preferences', 200, <String, Object?>{})
      ..on(
        'PATCH',
        '/me/notification-preferences',
        (_) => FakeResponse.apiError(500, 'INTERNAL'),
      );
    final c = h.container();
    c.listen(notificationPrefsProvider, (_, _) {});
    final before = await c.read(notificationPrefsProvider.future);
    await expectLater(
      c
          .read(notificationPrefsProvider.notifier)
          .setChannel('likes', push: !before.of('likes').push),
      throwsA(isA<AppFailure>()),
    );
    expect(
      c.read(notificationPrefsProvider).value?.of('likes').push,
      before.of('likes').push,
    );
    expect(before, isA<NotificationPrefs>());
  });
}
