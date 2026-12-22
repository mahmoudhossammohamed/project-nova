import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:nova_app/app/nova_app.dart';
import 'package:nova_app/app/router/app_router.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/features/security/data/security_repository.dart';
import 'package:nova_app/shared/models/reauth.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

/// Two-step verification and phone verification: data layer and screens.
void main() {
  const setupJson = {
    'secret': 'JBSWY3DPEHPK3PXP',
    'otpauthUri':
        'otpauth://totp/Nova:ada@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Nova',
    'issuer': 'Nova',
    'accountName': 'ada@example.com',
  };

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Finder field(String label) => find.widgetWithText(TextField, label);

  group('SecurityRepository', () {
    late TestHarness h;
    late SecurityRepository repo;

    setUp(() async {
      h = await TestHarness.create(tokens: seededTokens);
      repo = h.container().read(securityRepositoryProvider);
    });

    test(
      'status and setup are decoded; the secret stays out of logs',
      () async {
        h.http
          ..onJson('GET', '/auth/mfa', 200, {
            'enabled': true,
            'recoveryCodesRemaining': 7,
          })
          ..onJson('POST', '/auth/mfa/setup', 200, setupJson);

        final status = await repo.mfaStatus();
        expect(status.enabled, isTrue);
        expect(status.recoveryCodesRemaining, 7);

        final setup = await repo.beginMfaSetup();
        expect(setup.groupedSecret, 'JBSW Y3DP EHPK 3PXP');
        expect(setup.toString(), isNot(contains('JBSWY3DPEHPK3PXP')));
      },
    );

    test('enable sends the trimmed code, returns the recovery codes', () async {
      h.http.onJson('POST', '/auth/mfa/enable', 200, {
        'recoveryCodes': ['aaaa-1111', 'bbbb-2222'],
      });
      final codes = await repo.enableMfa(code: ' 123456 ');
      expect(codes, ['aaaa-1111', 'bbbb-2222']);
      expect(h.http.requestsTo('POST', '/auth/mfa/enable').single.data, {
        'code': '123456',
      });
    });

    test('a wrong confirmation code is an UnauthorizedFailure', () async {
      h.http.on(
        'POST',
        '/auth/mfa/enable',
        (_) => FakeResponse.apiError(401, 'MFA_INVALID'),
      );
      await expectLater(
        repo.enableMfa(code: '000000'),
        throwsA(isA<UnauthorizedFailure>()),
      );
    });

    test('disable / regenerate send password and one second factor', () async {
      h.http
        ..onJson('POST', '/auth/mfa/disable', 204)
        ..onJson('POST', '/auth/mfa/recovery-codes', 200, {
          'recoveryCodes': ['cccc-3333'],
        });

      await repo.disableMfa(
        Reauth(password: 'pw-12345', secondFactor: SecondFactor.code('123456')),
      );
      final codes = await repo.regenerateRecoveryCodes(
        Reauth(
          password: 'pw-12345',
          secondFactor: SecondFactor.recovery(' abcd-1234 '),
        ),
      );

      expect(h.http.requestsTo('POST', '/auth/mfa/disable').single.data, {
        'password': 'pw-12345',
        'mfaCode': '123456',
      });
      expect(
        h.http.requestsTo('POST', '/auth/mfa/recovery-codes').single.data,
        {'password': 'pw-12345', 'recoveryCode': 'abcd-1234'},
      );
      expect(codes, ['cccc-3333']);
    });

    test('phone: request, verify and remove', () async {
      h.http
        ..onJson('POST', '/auth/phone/request', 202, {
          'expiresInSeconds': 300,
          'resendAfterSeconds': 45,
        })
        ..onJson('POST', '/auth/phone/verify', 204)
        ..onJson('DELETE', '/auth/phone', 204);

      final sent = await repo.requestPhoneCode(phone: '+201001234567');
      expect(sent.expiresInSeconds, 300);
      expect(sent.resendAfterSeconds, 45);
      await repo.verifyPhone(code: '123456');
      await repo.removePhone(password: 'pw-12345');
      await repo.removePhone();

      expect(h.http.requestsTo('POST', '/auth/phone/request').single.data, {
        'phone': '+201001234567',
      });
      expect(h.http.requestsTo('POST', '/auth/phone/verify').single.data, {
        'code': '123456',
      });
      final removals = h.http.requestsTo('DELETE', '/auth/phone');
      expect(removals.first.data, {'password': 'pw-12345'});
      expect(removals.last.data, <String, Object?>{}, reason: 'no password');
    });

    test('no SMS provider ⇒ FEATURE_DISABLED (404)', () async {
      h.http.on(
        'POST',
        '/auth/phone/request',
        (_) => FakeResponse.apiError(404, 'FEATURE_DISABLED'),
      );
      await expectLater(
        repo.requestPhoneCode(phone: '+201001234567'),
        throwsA(
          isA<NotFoundFailure>().having(
            (f) => f.code,
            'code',
            'FEATURE_DISABLED',
          ),
        ),
      );
    });
  });

  group('screens', () {
    Future<(TestHarness, GoRouter)> openApp(
      WidgetTester tester, {
      Map<String, Object?>? me,
      String? route,
      String locale = 'en',
    }) async {
      tester.view.physicalSize = const Size(400, 1000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final h = await TestHarness.create(
        preferences: {
          'nova.pref.onboardingSeen': true,
          'nova.pref.locale': locale,
        },
        tokens: seededTokens,
      );
      signedInRoutes(h, me: me ?? meJson(settings: {'language': locale}));
      h.http.onJson('POST', '/auth/mfa/setup', 200, setupJson);
      await tester.pumpWidget(
        ProviderScope(overrides: h.overrides, child: const NovaApp()),
      );
      await settle(tester);
      final router = ProviderScope.containerOf(
        tester.element(find.byType(NovaApp)),
      ).read(routerProvider);
      if (route != null) {
        unawaited(router.push<void>(route));
        await settle(tester);
      }
      return (h, router);
    }

    List<String> captureClipboard(WidgetTester tester) {
      final copied = <String>[];
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          if (call.method == 'Clipboard.setData') {
            copied.add((call.arguments as Map)['text'] as String);
          }
          return null;
        },
      );
      addTearDown(
        () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          SystemChannels.platform,
          null,
        ),
      );
      return copied;
    }

    testWidgets('enrolment: key → code → recovery codes shown once', (
      tester,
    ) async {
      final copied = captureClipboard(tester);
      final (h, router) = await openApp(tester);
      h.http.onJson('POST', '/auth/mfa/enable', 200, {
        'recoveryCodes': ['aaaa-1111', 'bbbb-2222'],
      });
      unawaited(router.push<void>(AppRoutes.mfaSetup));
      await settle(tester);

      expect(find.text('JBSW Y3DP EHPK 3PXP'), findsOneWidget);
      await tester.tap(find.text('Copy key'));
      await tester.pump();
      expect(copied, ['JBSWY3DPEHPK3PXP']);

      await tester.enterText(field('Authentication code'), '123456');
      await tester.tap(find.text('Confirm and turn on'));
      await settle(tester);

      expect(h.http.requestsTo('POST', '/auth/mfa/enable').single.data, {
        'code': '123456',
      });
      expect(find.text('Save your recovery codes'), findsOneWidget);
      expect(find.byKey(const ValueKey('recovery-code-aaaa-1111')), findsOne);
      expect(find.byKey(const ValueKey('mfa-setup-key')), findsNothing);

      // "Done" needs the explicit confirmation; back is blocked meanwhile.
      NovaButton done() =>
          tester.widget<NovaButton>(find.widgetWithText(NovaButton, 'Done'));
      expect(done().onPressed, isNull);
      await tester.binding.handlePopRoute();
      await settle(tester);
      expect(find.text('Save your recovery codes'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('recovery-codes-saved')));
      await tester.pump();
      expect(done().onPressed, isNotNull);
      await tester.tap(find.text('Copy all codes'));
      await tester.pump();
      expect(copied.last, 'aaaa-1111\nbbbb-2222');

      await tester.tap(find.widgetWithText(NovaButton, 'Done'));
      await settle(tester);
      expect(find.text('Save your recovery codes'), findsNothing);
      expect(
        find.byKey(const ValueKey('recovery-code-aaaa-1111')),
        findsNothing,
      );
    });

    testWidgets('enrolment: a wrong code is explained and cleared', (
      tester,
    ) async {
      final (h, router) = await openApp(tester);
      h.http.on(
        'POST',
        '/auth/mfa/enable',
        (_) => FakeResponse.apiError(401, 'MFA_INVALID'),
      );
      unawaited(router.push<void>(AppRoutes.mfaSetup));
      await settle(tester);

      await tester.enterText(field('Authentication code'), '000000');
      await tester.tap(find.text('Confirm and turn on'));
      await settle(tester);

      expect(
        find.text('That code is incorrect or was already used. Try again.'),
        findsOneWidget,
      );
      expect(
        tester.widget<TextField>(field('Authentication code')).controller!.text,
        isEmpty,
      );
    });

    testWidgets('enrolment: already enabled shows the error with retry', (
      tester,
    ) async {
      final (h, router) = await openApp(tester);
      h.http.on(
        'POST',
        '/auth/mfa/setup',
        (_) => FakeResponse.apiError(409, 'MFA_ALREADY_ENABLED'),
      );
      unawaited(router.push<void>(AppRoutes.mfaSetup));
      await settle(tester);

      expect(find.text('Two-step verification is already on.'), findsOne);
      expect(find.text('Try again'), findsOneWidget);
    });

    testWidgets('enrolment renders in Arabic RTL without overflow', (
      tester,
    ) async {
      final (_, router) = await openApp(tester, locale: 'ar');
      unawaited(router.push<void>(AppRoutes.mfaSetup));
      await settle(tester);

      expect(find.text('إعداد تطبيق المصادقة'), findsOneWidget);
      expect(find.byKey(const ValueKey('mfa-setup-key')), findsOneWidget);
      expect(
        Directionality.of(
          tester.element(find.byKey(const ValueKey('mfa-setup-key'))),
        ),
        TextDirection.ltr,
        reason: 'the base32 key is always left-to-right',
      );
      expect(tester.takeException(), isNull);
    });

    testWidgets('status screen: turn off needs password and a code', (
      tester,
    ) async {
      final (h, router) = await openApp(tester);
      h.http
        ..onSequence('GET', '/auth/mfa', [
          (_) => FakeResponse.json(200, {
            'enabled': true,
            'recoveryCodesRemaining': 3,
          }),
          (_) => FakeResponse.json(200, {
            'enabled': false,
            'recoveryCodesRemaining': 0,
          }),
        ])
        ..onJson('POST', '/auth/mfa/disable', 204);
      unawaited(router.push<void>(AppRoutes.mfaSettings));
      await settle(tester);

      expect(find.text('Two-step verification is on'), findsOneWidget);
      expect(find.text('3 recovery codes left'), findsOneWidget);

      await tester.tap(find.widgetWithText(NovaButton, 'Turn off'));
      await settle(tester);
      expect(field('Password'), findsOneWidget);
      expect(field('Authentication code'), findsOneWidget);

      // Nothing is sent before both are filled in.
      await tester.tap(find.widgetWithText(NovaButton, 'Turn off'));
      await tester.pump();
      expect(h.http.requestsTo('POST', '/auth/mfa/disable'), isEmpty);

      await tester.enterText(field('Password'), 'pw-12345');
      await tester.enterText(field('Authentication code'), '123456');
      await tester.tap(find.widgetWithText(NovaButton, 'Turn off'));
      await settle(tester);

      expect(h.http.requestsTo('POST', '/auth/mfa/disable').single.data, {
        'password': 'pw-12345',
        'mfaCode': '123456',
      });
      // Back on the status screen, re-read from the server.
      expect(find.text('Two-step verification is off'), findsOneWidget);
    });

    testWidgets('status screen: new recovery codes via a recovery code', (
      tester,
    ) async {
      final (h, router) = await openApp(tester);
      h.http
        ..onJson('GET', '/auth/mfa', 200, {
          'enabled': true,
          'recoveryCodesRemaining': 1,
        })
        ..onJson('POST', '/auth/mfa/recovery-codes', 200, {
          'recoveryCodes': ['zzzz-9999'],
        });
      unawaited(router.push<void>(AppRoutes.mfaSettings));
      await settle(tester);

      await tester.tap(find.text('Get new recovery codes'));
      await settle(tester);
      await tester.tap(find.text('Use a recovery code instead'));
      await tester.pump();
      await tester.enterText(field('Password'), 'pw-12345');
      await tester.enterText(field('Recovery code'), 'abcd-1234');
      await tester.tap(find.text('Generate new codes'));
      await settle(tester);

      expect(
        h.http.requestsTo('POST', '/auth/mfa/recovery-codes').single.data,
        {'password': 'pw-12345', 'recoveryCode': 'abcd-1234'},
      );
      expect(find.byKey(const ValueKey('recovery-code-zzzz-9999')), findsOne);
    });

    testWidgets('a social-only account can leave the password out', (
      tester,
    ) async {
      final (h, router) = await openApp(tester);
      h.http.onJson('POST', '/auth/mfa/disable', 204);
      unawaited(router.push<void>(AppRoutes.mfaDisable));
      await settle(tester);

      await tester.tap(find.byKey(const ValueKey('reauth-no-password')));
      await tester.pump();
      expect(field('Password'), findsNothing);
      await tester.enterText(field('Authentication code'), '123456');
      await tester.tap(find.widgetWithText(NovaButton, 'Turn off'));
      await settle(tester);

      expect(h.http.requestsTo('POST', '/auth/mfa/disable').single.data, {
        'mfaCode': '123456',
      });
    });

    testWidgets('phone: number → code → verified (masked number shown)', (
      tester,
    ) async {
      final (h, router) = await openApp(tester);
      // Only the post-verification refresh reads `/me` from here on.
      h.http
        ..onJson(
          'GET',
          '/me',
          200,
          meJson(phoneVerified: true, phoneMasked: '+20******67'),
        )
        ..onJson('POST', '/auth/phone/request', 202, {
          'expiresInSeconds': 300,
          'resendAfterSeconds': 60,
        })
        ..onJson('POST', '/auth/phone/verify', 204);
      unawaited(router.push<void>(AppRoutes.phoneSettings));
      await settle(tester);

      await tester.enterText(field('Phone number'), 'abc');
      await tester.tap(find.text('Send code'));
      await tester.pump();
      expect(
        find.textContaining('international format'),
        findsOneWidget,
        reason: 'validated before any request',
      );
      expect(h.http.requestsTo('POST', '/auth/phone/request'), isEmpty);

      await tester.enterText(field('Phone number'), ' +20 100 123-4567 ');
      await tester.tap(find.text('Send code'));
      await settle(tester);
      expect(h.http.requestsTo('POST', '/auth/phone/request').single.data, {
        'phone': '+201001234567',
      });
      expect(
        find.text(
          'We sent a 6-digit code to +201001234567. It expires in 5 minutes.',
        ),
        findsOneWidget,
      );
      // The resend cooldown comes from the server's `resendAfterSeconds`.
      expect(find.textContaining('Resend in'), findsOneWidget);

      await tester.enterText(field('Verification code'), '123456');
      await tester.tap(find.text('Verify number'));
      await settle(tester);

      expect(h.http.requestsTo('POST', '/auth/phone/verify').single.data, {
        'code': '123456',
      });
      expect(find.byKey(const ValueKey('phone-masked')), findsOneWidget);
      expect(find.text('+20******67'), findsOneWidget);
    });

    testWidgets('phone: removing the number asks for the password', (
      tester,
    ) async {
      final (h, router) = await openApp(
        tester,
        me: meJson(phoneVerified: true, phoneMasked: '+20******67'),
      );
      h.http
        ..onJson('DELETE', '/auth/phone', 204)
        ..onJson('GET', '/me', 200, meJson());
      unawaited(router.push<void>(AppRoutes.phoneSettings));
      await settle(tester);

      await tester.tap(find.widgetWithText(NovaButton, 'Remove number'));
      await tester.pump();
      await tester.tap(find.widgetWithText(NovaButton, 'Remove number'));
      await tester.pump();
      expect(h.http.requestsTo('DELETE', '/auth/phone'), isEmpty);

      await tester.enterText(field('Password'), 'pw-12345');
      await tester.tap(find.widgetWithText(NovaButton, 'Remove number'));
      await settle(tester);

      expect(h.http.requestsTo('DELETE', '/auth/phone').single.data, {
        'password': 'pw-12345',
      });
      expect(find.byKey(const ValueKey('phone-masked')), findsNothing);
      expect(find.text('Send code'), findsOneWidget);
    });

    testWidgets('phone: FEATURE_DISABLED hides the whole phone UI', (
      tester,
    ) async {
      final (h, router) = await openApp(
        tester,
        route: AppRoutes.settingsSecurity,
      );
      h.http.on(
        'POST',
        '/auth/phone/request',
        (_) => FakeResponse.apiError(404, 'FEATURE_DISABLED'),
      );
      expect(find.text('Phone number'), findsOneWidget);

      await tester.tap(find.text('Phone number'));
      await settle(tester);
      await tester.enterText(field('Phone number'), '+201001234567');
      await tester.tap(find.text('Send code'));
      await settle(tester);
      expect(
        find.text('Phone verification isn’t available right now.'),
        findsOneWidget,
      );

      router.pop();
      await settle(tester);
      expect(find.text('Two-step verification'), findsOneWidget);
      expect(find.text('Phone number'), findsNothing);
    });

    testWidgets('security hub shows the two-step status and masked phone', (
      tester,
    ) async {
      await openApp(
        tester,
        me: meJson(
          mfaEnabled: true,
          phoneVerified: true,
          phoneMasked: '+20******67',
        ),
        route: AppRoutes.settingsSecurity,
      );
      expect(find.text('Two-step verification'), findsOneWidget);
      expect(find.text('On'), findsOneWidget);
      expect(find.text('+20******67'), findsOneWidget);
    });
  });
}
