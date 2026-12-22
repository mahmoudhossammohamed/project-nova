import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/failure_messages.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/network/error_mapper.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/features/auth/domain/entities/auth_state.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/auth/presentation/widgets/account_status_banner.dart';
import 'package:nova_app/features/auth/presentation/widgets/verify_email_banner.dart';
import 'package:nova_app/shared/models/me_view.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

/// `PENDING_VERIFICATION` / `RESTRICTED` accounts: model parsing, the 403s
/// answering rejected writes, the banners, and "never sign the user out".
void main() {
  group('MeView', () {
    test('parses the security fields and the new status/role values', () {
      final me = MeView.fromJson(
        meJson(
          status: 'PENDING_VERIFICATION',
          role: 'SUPPORT',
          phoneVerified: true,
          phoneMasked: '+20******67',
          mfaEnabled: true,
          accountType: 'CREATOR',
        ),
      );
      expect(me.status, UserStatus.pendingVerification);
      expect(me.role, UserRole.support);
      expect(me.phoneVerified, isTrue);
      expect(me.phoneMasked, '+20******67');
      expect(me.mfaEnabled, isTrue);
      expect(me.accountType, AccountType.creator);
      expect(me.isPendingVerification, isTrue);
      expect(me.isReadOnlyRestricted, isFalse);
      // Read-only states browse normally: they are not "confined".
      expect(me.isRestricted, isFalse);
      expect(
        MeView.fromJson(meJson(status: 'RESTRICTED')).isReadOnlyRestricted,
        isTrue,
      );
    });

    test('older payloads default the new fields', () {
      final json = meJson()
        ..remove('phoneVerified')
        ..remove('phoneMasked')
        ..remove('mfaEnabled')
        ..remove('accountType');
      final me = MeView.fromJson(json);
      expect(me.phoneVerified, isFalse);
      expect(me.phoneMasked, isNull);
      expect(me.mfaEnabled, isFalse);
      expect(me.accountType, AccountType.personal);
    });

    test('unknown future enum values do not crash parsing', () {
      final me = MeView.fromJson(
        meJson(status: 'SOMETHING_NEW', role: 'GALAXY_BRAIN', accountType: 'X'),
      );
      expect(me.status, UserStatus.active);
      expect(me.role, UserRole.user);
      expect(me.accountType, AccountType.personal);
    });
  });

  group('failures', () {
    test('ACCOUNT_RESTRICTED keeps details.reason', () {
      final failure = mapDioFailure(
        403,
        ApiErrorCode.accountRestricted,
        details: {'reason': ' Repeated spam '},
      );
      expect(failure, isA<ForbiddenFailure>());
      expect((failure as ForbiddenFailure).restrictionReason, 'Repeated spam');
      expect(failure.isReadOnlyRestricted, isTrue);
      expect(failure.isAccountStateBlock, isTrue);
    });

    testWidgets('read-only and 2FA codes have localised copy', (tester) async {
      late AppLocalizations l10n;
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Builder(
            builder: (context) {
              l10n = context.l10n;
              return const SizedBox();
            },
          ),
        ),
      );

      String text(AppFailure f) => f.localizedMessage(l10n);
      expect(
        text(
          const ForbiddenFailure(code: ApiErrorCode.accountPendingVerification),
        ),
        l10n.failureAccountPendingVerification,
      );
      expect(
        text(const ForbiddenFailure(code: ApiErrorCode.accountRestricted)),
        l10n.failureAccountRestricted,
      );
      expect(
        text(
          const ForbiddenFailure(
            code: ApiErrorCode.accountRestricted,
            restrictionReason: 'Spam',
          ),
        ),
        contains('Spam'),
      );
      expect(
        text(const UnauthorizedFailure(code: ApiErrorCode.mfaInvalid)),
        l10n.failureMfaInvalid,
      );
      expect(
        text(const ForbiddenFailure(code: ApiErrorCode.invalidCredentials)),
        l10n.failureWrongPassword,
      );
      for (final code in [
        ApiErrorCode.mfaRequired,
        ApiErrorCode.mfaEnrollmentRequired,
        ApiErrorCode.mfaAlreadyEnabled,
        ApiErrorCode.mfaNotEnabled,
        ApiErrorCode.otpInvalid,
        ApiErrorCode.otpExpired,
        ApiErrorCode.phoneAlreadyVerified,
        ApiErrorCode.oauthTokenInvalid,
        ApiErrorCode.oauthAccountExists,
      ]) {
        expect(
          text(ConflictFailure(code: code, message: 'raw server text')),
          isNot('raw server text'),
          reason: code,
        );
      }
      // A lock-out keeps its code but the wait time is what matters.
      expect(
        text(
          const RateLimitedFailure(
            code: ApiErrorCode.mfaInvalid,
            retryAfter: Duration(seconds: 42),
          ),
        ),
        l10n.failureRateLimitedIn(42),
      );
    });
  });

  group('rejected writes keep the session', () {
    Future<(TestHarness, ProviderContainer)> signedIn() async {
      final h = await TestHarness.create(tokens: seededTokens);
      signedInRoutes(h);
      final c = h.container();
      await c.read(authControllerProvider.future);
      return (h, c);
    }

    test('403 ACCOUNT_PENDING_VERIFICATION: no refresh, no sign-out, /me '
        're-read', () async {
      final (h, c) = await signedIn();
      h.http
        ..on(
          'POST',
          '/videos/v1/like',
          (_) => FakeResponse.apiError(
            403,
            ApiErrorCode.accountPendingVerification,
          ),
        )
        ..on(
          'GET',
          '/me',
          (_) => FakeResponse.json(200, meJson(status: 'PENDING_VERIFICATION')),
        );

      await expectLater(
        c.read(apiClientProvider).post('/videos/v1/like'),
        throwsA(
          isA<ForbiddenFailure>().having(
            (f) => f.isPendingVerification,
            'isPendingVerification',
            isTrue,
          ),
        ),
      );
      await Future<void>.delayed(const Duration(milliseconds: 20));

      expect(h.http.requestsTo('POST', '/auth/refresh'), isEmpty);
      expect(c.read(authStateProvider), isA<AuthAuthenticated>());
      expect(c.read(currentUserProvider)?.isPendingVerification, isTrue);
      expect(await h.tokenStore.read(), seededTokens);
    });

    test('403 ACCOUNT_RESTRICTED: reason is kept for the banner', () async {
      final (h, c) = await signedIn();
      h.http
        ..on(
          'POST',
          '/videos/v1/like',
          (_) => FakeResponse.json(403, {
            'statusCode': 403,
            'code': ApiErrorCode.accountRestricted,
            'message': 'restricted',
            'details': {'reason': 'Repeated spam'},
          }),
        )
        ..on(
          'GET',
          '/me',
          (_) => FakeResponse.json(200, meJson(status: 'RESTRICTED')),
        );

      await expectLater(
        c.read(apiClientProvider).post('/videos/v1/like'),
        throwsA(isA<ForbiddenFailure>()),
      );
      await Future<void>.delayed(const Duration(milliseconds: 20));

      expect(c.read(restrictionReasonProvider), 'Repeated spam');
      expect(c.read(currentUserProvider)?.isReadOnlyRestricted, isTrue);
      expect(c.read(authStateProvider), isA<AuthAuthenticated>());
      expect(h.http.requestsTo('POST', '/auth/refresh'), isEmpty);
    });

    test('a second-factor 401 is not mistaken for an expired token', () async {
      final (h, c) = await signedIn();
      h.http.on(
        'POST',
        '/auth/mfa/disable',
        (_) => FakeResponse.apiError(401, ApiErrorCode.mfaInvalid),
      );

      await expectLater(
        c.read(apiClientProvider).post('/auth/mfa/disable', data: {}),
        throwsA(
          isA<UnauthorizedFailure>().having(
            (f) => f.isMfaInvalid,
            'isMfaInvalid',
            isTrue,
          ),
        ),
      );
      expect(h.http.requestsTo('POST', '/auth/refresh'), isEmpty);
      expect(h.http.requestsTo('POST', '/auth/mfa/disable'), hasLength(1));
      expect(c.read(authStateProvider), isA<AuthAuthenticated>());
    });
  });

  group('banners', () {
    Future<void> pumpScope(
      WidgetTester tester, {
      required String status,
      String? reason,
    }) async {
      final h = await TestHarness.create();
      await tester.pumpWidget(
        h.app(
          extraOverrides: [
            currentUserProvider.overrideWithValue(
              MeView.fromJson(meJson(status: status)),
            ),
            restrictionReasonProvider.overrideWithBuild((ref, _) => reason),
          ],
          child: const Scaffold(
            body: AccountStatusScope(child: Text('app content')),
          ),
        ),
      );
      await tester.pump();
    }

    testWidgets('RESTRICTED shows a non-blocking banner with the reason', (
      tester,
    ) async {
      await pumpScope(tester, status: 'RESTRICTED', reason: 'Repeated spam');
      expect(find.byKey(const ValueKey('account-restricted-banner')), findsOne);
      expect(find.textContaining('Repeated spam'), findsOneWidget);
      expect(find.text('app content'), findsOneWidget);
    });

    testWidgets('RESTRICTED without a known reason shows the generic text', (
      tester,
    ) async {
      await pumpScope(tester, status: 'RESTRICTED');
      expect(
        find.textContaining('Your account is in read-only mode'),
        findsOneWidget,
      );
    });

    testWidgets('an active account sees no banner', (tester) async {
      await pumpScope(tester, status: 'ACTIVE');
      expect(
        find.byKey(const ValueKey('account-restricted-banner')),
        findsNothing,
      );
      expect(find.text('app content'), findsOneWidget);
    });

    testWidgets('PENDING_VERIFICATION reminds even when the verification '
        'feature flag is off', (tester) async {
      final h = await TestHarness.create(withDefaultRoutes: false);
      h.http.onJson('GET', '/config', 200, {
        'features': {'verification': false},
      });
      await tester.pumpWidget(
        h.app(
          extraOverrides: [
            currentUserProvider.overrideWithValue(
              MeView.fromJson(
                meJson(status: 'PENDING_VERIFICATION', emailVerified: false),
              ),
            ),
          ],
          child: const Scaffold(body: VerifyEmailBanner()),
        ),
      );
      await tester.pump();
      // Let the runtime-config request finish (no timers left behind).
      for (var i = 0; i < 5; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(find.textContaining('read-only until you verify'), findsOneWidget);
      expect(find.text('Verify'), findsOneWidget);
    });
  });
}

/// Builds the failure the API client would produce for [status] / [code].
AppFailure mapDioFailure(
  int status,
  String code, {
  Map<String, Object?>? details,
}) => mapErrorResponse(
  Response<Object?>(
    requestOptions: RequestOptions(),
    statusCode: status,
    data: {
      'statusCode': status,
      'code': code,
      'message': 'x',
      'details': ?details,
    },
  ),
);
