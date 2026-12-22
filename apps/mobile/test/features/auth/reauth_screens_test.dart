import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/app/nova_app.dart';
import 'package:nova_app/app/router/app_router.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/routing/routes.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

/// Delete account / change e-mail: the password is optional for accounts
/// created through social sign-in and a code is sent when two-step
/// verification is on.
void main() {
  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Finder field(String label) => find.widgetWithText(TextField, label);

  Future<(TestHarness, GoRouter)> open(
    WidgetTester tester,
    String route, {
    bool mfaEnabled = false,
  }) async {
    tester.view.physicalSize = const Size(400, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final h = await TestHarness.create(
      preferences: {'nova.pref.onboardingSeen': true},
      tokens: seededTokens,
    );
    signedInRoutes(h, me: meJson(mfaEnabled: mfaEnabled));
    await tester.pumpWidget(
      ProviderScope(overrides: h.overrides, child: const NovaApp()),
    );
    await settle(tester);
    final router = ProviderScope.containerOf(
      tester.element(find.byType(NovaApp)),
    ).read(routerProvider);
    unawaited(router.push<void>(route));
    await settle(tester);
    return (h, router);
  }

  Future<void> confirmDelete(WidgetTester tester) async {
    await tester.tap(find.widgetWithText(NovaButton, 'Delete my account'));
    await tester.pumpAndSettle();
    await tester.tap(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.text('Delete my account'),
      ),
    );
    await settle(tester);
  }

  group('delete account', () {
    testWidgets('with two-step verification the password and a code are sent', (
      tester,
    ) async {
      final (h, _) = await open(
        tester,
        AppRoutes.deleteAccount,
        mfaEnabled: true,
      );
      h.http.onJson('POST', '/me/delete', 200, {
        'deletionScheduledAt': '2025-02-01T00:00:00.000Z',
      });
      expect(field('Authentication code'), findsOneWidget);

      await tester.enterText(
        field('Enter your password to confirm'),
        'pw-12345',
      );
      await tester.enterText(field('Authentication code'), '123456');
      await confirmDelete(tester);

      expect(h.http.requestsTo('POST', '/me/delete').single.data, {
        'password': 'pw-12345',
        'mfaCode': '123456',
      });
      expect(await h.tokenStore.read(), isNull);
    });

    testWidgets(
      'a social-only account confirms deletion by email without a password',
      (tester) async {
        final (h, _) = await open(tester, AppRoutes.deleteAccount);
        h.http.onJson('POST', '/me/reauth/email-code', 202);
        h.http.onJson('POST', '/me/delete', 200, {
          'deletionScheduledAt': '2025-02-01T00:00:00.000Z',
        });
        expect(field('Authentication code'), findsNothing);

        await tester.tap(find.byKey(const ValueKey('reauth-no-password')));
        await tester.pump();
        expect(field('Enter your password to confirm'), findsNothing);
        await tester.tap(find.text('Send code to current email'));
        await settle(tester);
        expect(h.http.requestsTo('POST', '/me/reauth/email-code').single.data, {
          'action': 'delete-account',
        });
        await tester.enterText(field('Email code'), '012345');
        await confirmDelete(tester);

        expect(h.http.requestsTo('POST', '/me/delete').single.data, {
          'emailCode': '012345',
        });
      },
    );

    testWidgets('MFA_REQUIRED from a stale profile reveals the code field', (
      tester,
    ) async {
      final (h, _) = await open(tester, AppRoutes.deleteAccount);
      h.http.on(
        'POST',
        '/me/delete',
        (_) => FakeResponse.apiError(401, 'MFA_REQUIRED'),
      );
      await tester.enterText(
        field('Enter your password to confirm'),
        'pw-12345',
      );
      await confirmDelete(tester);

      expect(field('Authentication code'), findsOneWidget);
      // Not an expired session: the user is still signed in.
      expect(h.http.requestsTo('POST', '/auth/refresh'), isEmpty);
      expect(await h.tokenStore.read(), seededTokens);
    });
  });

  group('change e-mail', () {
    testWidgets('without password or MFA the code goes to the current inbox', (
      tester,
    ) async {
      final (h, _) = await open(tester, AppRoutes.changeEmail);
      h.http.onJson('POST', '/me/reauth/email-code', 202);
      h.http.onJson('POST', '/me/email/change', 202);
      await tester.enterText(field('New email'), 'new@example.com');
      await tester.tap(find.byKey(const ValueKey('reauth-no-password')));
      await tester.pump();
      await tester.tap(find.text('Send code to current email'));
      await settle(tester);
      expect(h.http.requestsTo('POST', '/me/reauth/email-code').single.data, {
        'action': 'email-change',
      });
      await tester.enterText(field('Email code'), '012345');
      await tester.tap(find.text('Send verification'));
      await settle(tester);
      expect(h.http.requestsTo('POST', '/me/email/change').single.data, {
        'newEmail': 'new@example.com',
        'emailCode': '012345',
      });
    });

    testWidgets('sends password and code for an MFA account', (tester) async {
      final (h, _) = await open(
        tester,
        AppRoutes.changeEmail,
        mfaEnabled: true,
      );
      h.http.onJson('POST', '/me/email/change', 204);

      await tester.enterText(field('New email'), 'new@example.com');
      await tester.enterText(field('Current password'), 'pw-12345');
      await tester.enterText(field('Authentication code'), '123456');
      await tester.tap(find.text('Send verification'));
      await settle(tester);

      expect(h.http.requestsTo('POST', '/me/email/change').single.data, {
        'newEmail': 'new@example.com',
        'password': 'pw-12345',
        'mfaCode': '123456',
      });
      expect(
        find.text('Check your new inbox to confirm the change.'),
        findsOne,
      );
    });

    testWidgets('a social-only account sends only the code', (tester) async {
      final (h, _) = await open(
        tester,
        AppRoutes.changeEmail,
        mfaEnabled: true,
      );
      h.http.onJson('POST', '/me/email/change', 204);

      await tester.enterText(field('New email'), 'new@example.com');
      await tester.tap(find.byKey(const ValueKey('reauth-no-password')));
      await tester.pump();
      await tester.enterText(field('Authentication code'), '123456');
      await tester.tap(find.text('Send verification'));
      await settle(tester);

      expect(h.http.requestsTo('POST', '/me/email/change').single.data, {
        'newEmail': 'new@example.com',
        'mfaCode': '123456',
      });
    });

    testWidgets('MFA_REQUIRED reveals the code field', (tester) async {
      final (h, _) = await open(tester, AppRoutes.changeEmail);
      h.http.on(
        'POST',
        '/me/email/change',
        (_) => FakeResponse.apiError(401, 'MFA_REQUIRED'),
      );
      await tester.enterText(field('New email'), 'new@example.com');
      await tester.enterText(field('Current password'), 'pw-12345');
      await tester.tap(find.text('Send verification'));
      await settle(tester);

      expect(field('Authentication code'), findsOneWidget);
    });
  });
}
