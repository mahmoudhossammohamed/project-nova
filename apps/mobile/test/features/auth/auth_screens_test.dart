import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/features/auth/presentation/screens/delete_account_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/forgot_password_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/login_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/register_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/reset_password_screen.dart';
import 'package:nova_app/features/auth/presentation/screens/verify_email_screen.dart';
import 'package:nova_app/features/auth/presentation/widgets/resend_verification_button.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

Future<void> pumpScreen(
  WidgetTester tester,
  TestHarness h,
  Widget screen, {
  Locale locale = const Locale('en'),
  Brightness brightness = Brightness.light,
}) async {
  tester.view.physicalSize = const Size(800, 1800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    h.app(child: screen, locale: locale, brightness: brightness),
  );
  await tester.pump(const Duration(milliseconds: 100));
}

Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 6; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

Finder field(String label) => find.widgetWithText(TextField, label);

void main() {
  group('LoginScreen', () {
    testWidgets('validates required fields before calling the API', (
      tester,
    ) async {
      final h = await TestHarness.create();
      await pumpScreen(tester, h, const LoginScreen());
      await tester.tap(find.text('Sign in').last);
      await tester.pump();

      expect(find.text('This field is required.'), findsNWidgets(2));
      expect(h.http.requestsTo('POST', '/auth/login'), isEmpty);
    });

    testWidgets('shows a loading state, disables inputs, then recovers', (
      tester,
    ) async {
      final h = await TestHarness.create();
      final gate = Completer<void>();
      h.http.on('POST', '/auth/login', (_) async {
        await gate.future;
        return FakeResponse.apiError(401, 'INVALID_CREDENTIALS');
      });
      await pumpScreen(tester, h, const LoginScreen());
      await tester.enterText(field('Email or username'), 'ada');
      await tester.enterText(field('Password'), 'secret-123');
      await tester.tap(find.text('Sign in').last);
      await tester.pump();

      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      expect(
        tester.widget<TextField>(field('Email or username')).enabled,
        isFalse,
      );

      gate.complete();
      await settle(tester);
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(
        find.text('Incorrect email, username or password.'),
        findsOneWidget,
      );
      expect(
        tester.widget<TextField>(field('Email or username')).enabled,
        isTrue,
      );
    });

    testWidgets('maps server field errors under the right input', (
      tester,
    ) async {
      final h = await TestHarness.create();
      h.http.on(
        'POST',
        '/auth/login',
        (_) => FakeResponse.apiError(
          400,
          'VALIDATION_FAILED',
          details: [
            {'field': 'password', 'message': 'password is too short'},
          ],
        ),
      );
      await pumpScreen(tester, h, const LoginScreen());
      await tester.enterText(field('Email or username'), 'ada');
      await tester.enterText(field('Password'), 'x');
      await tester.tap(find.text('Sign in').last);
      await settle(tester);

      final fieldErrors = find.descendant(
        of: find.ancestor(
          of: field('Password'),
          matching: find.byType(NovaTextField),
        ),
        matching: find.text('password is too short'),
      );
      expect(fieldErrors, findsOneWidget);
    });

    testWidgets('an offline failure is reported without leaving the form', (
      tester,
    ) async {
      final h = await TestHarness.create();
      h.http.on('POST', '/auth/login', (_) => FakeResponse.offline());
      await pumpScreen(tester, h, const LoginScreen());
      await tester.enterText(field('Email or username'), 'ada');
      await tester.enterText(field('Password'), 'secret-123');
      await tester.tap(find.text('Sign in').last);
      await settle(tester);

      expect(find.textContaining('You’re offline'), findsOneWidget);
    });

    testWidgets('submits the identifier and trims it', (tester) async {
      final h = await TestHarness.create();
      h.http.onJson('POST', '/auth/login', 200, authResponseJson());
      h.http.onJson('GET', '/me', 200, meJson());
      await pumpScreen(tester, h, const LoginScreen());
      await tester.enterText(field('Email or username'), '  ada  ');
      await tester.enterText(field('Password'), 'secret-123');
      await tester.testTextInput.receiveAction(TextInputAction.done);
      await settle(tester);

      final request = h.http.requestsTo('POST', '/auth/login').single;
      expect(request.data, containsPair('identifier', 'ada'));
    });

    testWidgets('hides the create-account link when sign-ups are closed', (
      tester,
    ) async {
      final h = await TestHarness.create(withDefaultRoutes: false);
      h.http.onJson('GET', '/config', 200, {
        'features': {
          'stories': true,
          'verification': true,
          'registration': false,
        },
      });
      await pumpScreen(tester, h, const LoginScreen());
      await settle(tester);
      expect(find.text('Create an account'), findsNothing);
    });

    testWidgets('renders RTL Arabic with the localised copy', (tester) async {
      final h = await TestHarness.create();
      await pumpScreen(
        tester,
        h,
        const LoginScreen(),
        locale: const Locale('ar'),
      );
      expect(find.text('مرحبًا بعودتك'), findsOneWidget);
      final direction = Directionality.of(
        tester.element(find.byType(LoginScreen)),
      );
      expect(direction, TextDirection.rtl);
      expect(tester.takeException(), isNull);
    });

    testWidgets('renders in the dark theme', (tester) async {
      final h = await TestHarness.create();
      await pumpScreen(
        tester,
        h,
        const LoginScreen(),
        brightness: Brightness.dark,
      );
      final theme = Theme.of(tester.element(find.byType(LoginScreen)));
      expect(theme.brightness, Brightness.dark);
      expect(find.text('Welcome back'), findsOneWidget);
    });
  });

  group('RegisterScreen', () {
    testWidgets('requires fields and the terms checkbox', (tester) async {
      final h = await TestHarness.create();
      await pumpScreen(tester, h, const RegisterScreen());
      await tester.ensureVisible(find.text('Create account').last);
      await tester.tap(find.text('Create account').last);
      await tester.pump();

      expect(find.text('This field is required.'), findsWidgets);
      expect(
        find.text(
          'Accept the Terms of Service and Privacy Policy to continue.',
        ),
        findsOneWidget,
      );
      expect(h.http.requestsTo('POST', '/auth/register'), isEmpty);
    });

    testWidgets('debounces the username availability check', (tester) async {
      final h = await TestHarness.create();
      h.http.onJson('GET', '/auth/username-available', 200, {
        'available': false,
        'reason': 'taken',
      });
      await pumpScreen(tester, h, const RegisterScreen());

      await tester.enterText(field('Username'), 'ad');
      await tester.pump(const Duration(milliseconds: 200));
      await tester.enterText(field('Username'), 'ada_l');
      await tester.pump(const Duration(milliseconds: 200));
      expect(h.http.requestsTo('GET', '/auth/username-available'), isEmpty);

      await tester.pump(RegisterScreen.usernameDebounce);
      await settle(tester);
      final calls = h.http.requestsTo('GET', '/auth/username-available');
      expect(calls, hasLength(1));
      expect(calls.single.queryParameters, containsPair('username', 'ada_l'));
      expect(find.text('@ada_l is already taken'), findsOneWidget);
    });

    testWidgets('an available username is confirmed', (tester) async {
      final h = await TestHarness.create();
      h.http.onJson('GET', '/auth/username-available', 200, {
        'available': true,
      });
      await pumpScreen(tester, h, const RegisterScreen());
      await tester.enterText(field('Username'), 'grace');
      await tester.pump(RegisterScreen.usernameDebounce);
      await settle(tester);
      expect(find.text('@grace is available'), findsOneWidget);
    });

    testWidgets('lower-cases usernames and rejects whitespace', (tester) async {
      final h = await TestHarness.create();
      await pumpScreen(tester, h, const RegisterScreen());
      await tester.enterText(field('Username'), 'Ada Lovelace');
      expect(
        tester.widget<TextField>(field('Username')).controller!.text,
        'adalovelace',
      );
    });

    testWidgets('EMAIL_TAKEN is shown under the email field, not as a banner', (
      tester,
    ) async {
      final h = await TestHarness.create();
      h.http.onJson('GET', '/auth/username-available', 200, {
        'available': true,
      });
      h.http.on(
        'POST',
        '/auth/register',
        (_) => FakeResponse.apiError(409, 'EMAIL_TAKEN'),
      );
      await pumpScreen(tester, h, const RegisterScreen());
      await tester.enterText(field('Email'), 'ada@example.com');
      await tester.enterText(field('Username'), 'ada_l');
      await tester.enterText(field('Password'), 'correct-horse-9');
      await tester.ensureVisible(find.byType(Checkbox));
      await tester.tap(find.byType(Checkbox));
      await tester.pump();
      await tester.ensureVisible(find.text('Create account').last);
      await tester.tap(find.text('Create account').last);
      await settle(tester);

      final request = h.http.requestsTo('POST', '/auth/register').single;
      expect(
        request.data,
        allOf(
          containsPair('email', 'ada@example.com'),
          containsPair('username', 'ada_l'),
        ),
      );
      expect(
        find.text('An account with this email already exists.'),
        findsOneWidget,
      );
      expect(find.byType(NovaBanner), findsNothing);
    });

    testWidgets('password strength hint reacts to typing', (tester) async {
      final h = await TestHarness.create();
      await pumpScreen(tester, h, const RegisterScreen());
      await tester.enterText(field('Password'), 'a');
      await tester.pump();
      expect(find.textContaining('Weak'), findsWidgets);
      await tester.enterText(field('Password'), 'Correct-horse-battery-9!');
      await tester.pump();
      expect(find.textContaining('Strong'), findsWidgets);
    });

    testWidgets('shows a paused notice when registration is closed', (
      tester,
    ) async {
      final h = await TestHarness.create(withDefaultRoutes: false);
      h.http.onJson('GET', '/config', 200, {
        'features': {
          'stories': true,
          'verification': true,
          'registration': false,
        },
      });
      await pumpScreen(tester, h, const RegisterScreen());
      await settle(tester);
      expect(find.text('Sign-ups are paused'), findsOneWidget);
    });

    testWidgets('renders in Arabic RTL without overflow', (tester) async {
      final h = await TestHarness.create();
      await pumpScreen(
        tester,
        h,
        const RegisterScreen(),
        locale: const Locale('ar'),
        brightness: Brightness.dark,
      );
      expect(find.text('أنشئ حسابك'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  group('ForgotPasswordScreen', () {
    testWidgets('validates the email, then confirms without leaking', (
      tester,
    ) async {
      final h = await TestHarness.create();
      h.http.onJson('POST', '/auth/forgot-password', 202);
      await pumpScreen(tester, h, const ForgotPasswordScreen());

      await tester.tap(find.text('Send reset link'));
      await tester.pump();
      expect(find.text('Enter a valid email address.'), findsNothing);
      expect(find.text('This field is required.'), findsOneWidget);
      expect(h.http.requestsTo('POST', '/auth/forgot-password'), isEmpty);

      await tester.enterText(field('Email'), 'not-an-email');
      await tester.tap(find.text('Send reset link'));
      await tester.pump();
      expect(find.text('Enter a valid email address.'), findsOneWidget);

      await tester.enterText(field('Email'), 'ada@example.com');
      await tester.tap(find.text('Send reset link'));
      await settle(tester);
      expect(find.text('Check your inbox'), findsOneWidget);
      expect(find.textContaining('ada@example.com'), findsOneWidget);
    });
  });

  group('ResetPasswordScreen', () {
    testWidgets('without a token explains and offers a new link', (
      tester,
    ) async {
      final h = await TestHarness.create();
      await pumpScreen(tester, h, const ResetPasswordScreen());
      expect(find.text('This link doesn’t work'), findsOneWidget);
      expect(find.text('Request a new link'), findsOneWidget);
    });

    testWidgets('checks the confirmation and submits the token', (
      tester,
    ) async {
      final h = await TestHarness.create();
      h.http.onJson('POST', '/auth/reset-password', 204);
      await pumpScreen(tester, h, const ResetPasswordScreen(token: 'tok-1'));

      await tester.enterText(field('New password'), 'correct-horse-9');
      await tester.enterText(field('Confirm new password'), 'different-pw-9');
      await tester.tap(find.text('Update password'));
      await tester.pump();
      expect(find.text('Passwords don’t match.'), findsOneWidget);
      expect(h.http.requestsTo('POST', '/auth/reset-password'), isEmpty);

      await tester.enterText(field('Confirm new password'), 'correct-horse-9');
      await tester.tap(find.text('Update password'));
      await settle(tester);
      final request = h.http.requestsTo('POST', '/auth/reset-password').single;
      expect(
        request.data,
        allOf(
          containsPair('token', 'tok-1'),
          containsPair('newPassword', 'correct-horse-9'),
        ),
      );
      expect(find.text('Password updated'), findsOneWidget);
    });

    testWidgets('an expired token offers to request a new link', (
      tester,
    ) async {
      final h = await TestHarness.create();
      h.http.on(
        'POST',
        '/auth/reset-password',
        (_) => FakeResponse.apiError(400, 'TOKEN_INVALID'),
      );
      await pumpScreen(tester, h, const ResetPasswordScreen(token: 'stale'));
      await tester.enterText(field('New password'), 'correct-horse-9');
      await tester.enterText(field('Confirm new password'), 'correct-horse-9');
      await tester.tap(find.text('Update password'));
      await settle(tester);
      expect(
        find.text(
          'The reset link is incomplete or has expired. Request a new one to continue.',
        ),
        findsOneWidget,
      );
      expect(find.text('Request a new link'), findsOneWidget);
    });
  });

  group('VerifyEmailScreen', () {
    testWidgets('verifies the token from the deep link', (tester) async {
      final h = await TestHarness.create();
      h.http.onJson('POST', '/auth/verify-email', 204);
      await pumpScreen(tester, h, const VerifyEmailScreen(token: 'abc'));
      await settle(tester);

      expect(find.text('Email verified'), findsOneWidget);
      final request = h.http.requestsTo('POST', '/auth/verify-email').single;
      expect(request.data, containsPair('token', 'abc'));
    });

    testWidgets('an invalid token is reported', (tester) async {
      final h = await TestHarness.create();
      h.http.on(
        'POST',
        '/auth/verify-email',
        (_) => FakeResponse.apiError(400, 'TOKEN_INVALID'),
      );
      await pumpScreen(tester, h, const VerifyEmailScreen(token: 'bad'));
      await settle(tester);
      expect(find.text('We couldn’t verify your email'), findsOneWidget);
      expect(find.text('This link is invalid or has expired.'), findsOneWidget);
    });

    testWidgets('resend starts a cooldown and blocks double taps', (
      tester,
    ) async {
      final h = await TestHarness.create();
      h.http.onJson('POST', '/auth/resend-verification', 204);
      await pumpScreen(
        tester,
        h,
        const Scaffold(body: ResendVerificationButton()),
      );
      await tester.tap(find.text('Resend email'));
      await settle(tester);
      expect(
        h.http.requestsTo('POST', '/auth/resend-verification'),
        hasLength(1),
      );
      expect(find.textContaining('Resend in'), findsOneWidget);

      await tester.tap(find.textContaining('Resend in'), warnIfMissed: false);
      await tester.pump();
      expect(
        h.http.requestsTo('POST', '/auth/resend-verification'),
        hasLength(1),
      );

      await tester.pump(ResendVerificationButton.cooldown);
      await tester.pump(const Duration(seconds: 1));
      expect(find.text('Resend email'), findsOneWidget);
    });
  });

  group('DeleteAccountScreen', () {
    testWidgets('explains the grace period and requires the password', (
      tester,
    ) async {
      final h = await TestHarness.create();
      await pumpScreen(tester, h, const DeleteAccountScreen());
      expect(find.textContaining('After a grace period'), findsOneWidget);
      expect(find.textContaining('Sign in again before'), findsOneWidget);

      await tester.tap(find.text('Delete my account'));
      await tester.pump();
      expect(find.text('This field is required.'), findsOneWidget);
      expect(h.http.requestsTo('POST', '/me/delete'), isEmpty);
    });

    testWidgets('asks for confirmation before deleting', (tester) async {
      final h = await TestHarness.create(tokens: seededTokens);
      signedInRoutes(h);
      h.http.onJson('POST', '/me/delete', 200, {
        'deletionScheduledAt': '2025-07-15T12:00:00.000Z',
      });
      await pumpScreen(tester, h, const DeleteAccountScreen());
      await tester.enterText(
        field('Enter your password to confirm'),
        'correct-horse-9',
      );
      await tester.tap(find.text('Delete my account'));
      await tester.pumpAndSettle();
      expect(find.text('Delete your account?'), findsOneWidget);

      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(h.http.requestsTo('POST', '/me/delete'), isEmpty);
    });
  });
}
