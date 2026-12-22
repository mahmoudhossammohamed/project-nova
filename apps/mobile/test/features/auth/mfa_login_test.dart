import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/features/auth/presentation/screens/login_screen.dart';

import '../../support/fake_http_adapter.dart';
import '../../support/fixtures.dart';
import '../../support/harness.dart';

/// Second step of the sign-in (`MFA_REQUIRED` → authenticator / recovery code).
void main() {
  Future<TestHarness> pumpLogin(
    WidgetTester tester, {
    required List<FakeHandler> loginAnswers,
    Locale locale = const Locale('en'),
  }) async {
    final h = await TestHarness.create();
    h.http
      ..onSequence('POST', '/auth/login', loginAnswers)
      ..onJson('GET', '/me', 200, meJson());
    tester.view.physicalSize = const Size(800, 1800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(h.app(child: const LoginScreen(), locale: locale));
    await tester.pump(const Duration(milliseconds: 100));
    return h;
  }

  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Finder field(String label) => find.widgetWithText(TextField, label);

  Future<void> submitPassword(WidgetTester tester) async {
    await tester.enterText(field('Email or username'), 'ada');
    await tester.enterText(field('Password'), 'secret-pass-1');
    await tester.tap(find.text('Sign in').last);
    await settle(tester);
  }

  FakeHandler mfaRequired() =>
      (_) => FakeResponse.apiError(401, 'MFA_REQUIRED');

  testWidgets('MFA_REQUIRED reveals the code step (not an error) and the '
      'code is sent with the same credentials', (tester) async {
    final h = await pumpLogin(
      tester,
      loginAnswers: [
        mfaRequired(),
        (_) => FakeResponse.json(200, authResponseJson()),
      ],
    );
    await submitPassword(tester);

    expect(find.text('Two-step verification'), findsOneWidget);
    expect(field('Authentication code'), findsOneWidget);
    expect(field('Password'), findsNothing);
    expect(
      find.text('Enter the code from your authenticator app to continue.'),
      findsNothing,
      reason: 'the second step is a normal part of signing in',
    );

    await tester.enterText(field('Authentication code'), '123456');
    await tester.tap(find.text('Verify and sign in'));
    await settle(tester);

    final [first, second] = h.http.requestsTo('POST', '/auth/login');
    expect(first.data, {'identifier': 'ada', 'password': 'secret-pass-1'});
    expect(second.data, {
      'identifier': 'ada',
      'password': 'secret-pass-1',
      'mfaCode': '123456',
    });
    expect((await h.tokenStore.read())?.accessToken, 'access-1');
  });

  testWidgets('a recovery code can be used instead of the authenticator', (
    tester,
  ) async {
    final h = await pumpLogin(
      tester,
      loginAnswers: [
        mfaRequired(),
        (_) => FakeResponse.json(200, authResponseJson()),
      ],
    );
    await submitPassword(tester);

    await tester.tap(find.text('Use a recovery code instead'));
    await tester.pump();
    expect(field('Recovery code'), findsOneWidget);
    await tester.enterText(field('Recovery code'), ' abcd-1234 ');
    await tester.tap(find.text('Verify and sign in'));
    await settle(tester);

    final second = h.http.requestsTo('POST', '/auth/login').last.data;
    expect(second, containsPair('recoveryCode', 'abcd-1234'));
    expect(second, isNot(contains('mfaCode')));
  });

  testWidgets('a wrong code stays on the step, explains and clears the field', (
    tester,
  ) async {
    await pumpLogin(
      tester,
      loginAnswers: [
        mfaRequired(),
        (_) => FakeResponse.apiError(401, 'MFA_INVALID'),
      ],
    );
    await submitPassword(tester);
    await tester.enterText(field('Authentication code'), '654321');
    await tester.tap(find.text('Verify and sign in'));
    await settle(tester);

    expect(
      find.text('That code is incorrect or was already used. Try again.'),
      findsOneWidget,
    );
    expect(field('Authentication code'), findsOneWidget);
    expect(
      tester.widget<TextField>(field('Authentication code')).controller!.text,
      isEmpty,
    );
  });

  testWidgets('a lock-out (429) tells the user how long to wait', (
    tester,
  ) async {
    await pumpLogin(
      tester,
      loginAnswers: [
        mfaRequired(),
        (_) => FakeResponse.apiError(
          429,
          'RATE_LIMITED',
          headers: {
            'retry-after': ['30'],
          },
        ),
      ],
    );
    await submitPassword(tester);
    await tester.enterText(field('Authentication code'), '111111');
    await tester.tap(find.text('Verify and sign in'));
    await settle(tester);

    expect(find.text('Too many attempts. Try again in 30 seconds.'), findsOne);
  });

  testWidgets('the code must be 6 digits before anything is sent', (
    tester,
  ) async {
    final h = await pumpLogin(tester, loginAnswers: [mfaRequired()]);
    await submitPassword(tester);
    await tester.enterText(field('Authentication code'), '12');
    await tester.tap(find.text('Verify and sign in'));
    await tester.pump();

    expect(find.text('Enter the 6-digit code.'), findsOneWidget);
    expect(h.http.requestsTo('POST', '/auth/login'), hasLength(1));
  });

  testWidgets('Back returns to the credentials; the password is only kept in '
      'memory, never persisted', (tester) async {
    final h = await pumpLogin(tester, loginAnswers: [mfaRequired()]);
    await submitPassword(tester);
    await tester.tap(find.text('Back'));
    await tester.pump();

    expect(field('Password'), findsOneWidget);
    expect(
      tester.widget<TextField>(field('Password')).controller!.text,
      'secret-pass-1',
    );
    expect(await h.tokenStore.read(), isNull);
    for (final key in h.prefs.getKeys()) {
      expect('${h.prefs.get(key)}', isNot(contains('secret-pass-1')));
    }
  });

  testWidgets('renders the second step in Arabic RTL without overflow', (
    tester,
  ) async {
    await pumpLogin(
      tester,
      loginAnswers: [mfaRequired()],
      locale: const Locale('ar'),
    );
    await tester.enterText(find.byType(TextField).at(0), 'ada');
    await tester.enterText(find.byType(TextField).at(1), 'secret-pass-1');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await settle(tester);

    expect(find.text('التحقق بخطوتين'), findsOneWidget);
    expect(
      Directionality.of(tester.element(find.byType(LoginScreen))),
      TextDirection.rtl,
    );
    expect(tester.takeException(), isNull);
  });
}
