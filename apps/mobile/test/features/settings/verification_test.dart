import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/app/nova_app.dart';
import 'package:nova_app/app/router/app_router.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/features/settings/domain/settings_models.dart';

import '../../support/fixtures.dart';
import '../../support/harness.dart';

/// `GET /me/verification` now returns `{accountType, levels, request}`; a
/// rejected request can be appealed once (`POST /me/verification/:id/appeal`).
void main() {
  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Map<String, Object?> overview({Map<String, Object?>? request}) => {
    'isVerified': false,
    'verifiedAt': null,
    'accountType': 'PERSONAL',
    'levels': {
      'email': true,
      'phone': false,
      'creator': false,
      'business': false,
      'badge': false,
    },
    'request': request,
  };

  Map<String, Object?> request({
    String status = 'REJECTED',
    bool canAppeal = true,
    bool isAppeal = false,
  }) => {
    'id': 'req-1',
    'status': status,
    'category': 'CREATOR',
    'fullName': 'Ada Lovelace',
    'statement': 'I write programs.',
    'links': <String>[],
    'documentsCount': 0,
    'reviewNote': status == 'PENDING' ? null : 'Not enough information',
    'isAppeal': isAppeal,
    'canAppeal': canAppeal,
    'expiresAt': null,
    'createdAt': '2025-01-01T00:00:00.000Z',
    'reviewedAt': '2025-01-02T00:00:00.000Z',
  };

  Future<TestHarness> open(
    WidgetTester tester,
    Map<String, Object?> body,
  ) async {
    tester.view.physicalSize = const Size(400, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final h = await TestHarness.create(
      preferences: {'nova.pref.onboardingSeen': true},
      tokens: seededTokens,
    );
    signedInRoutes(h);
    h.http.onJson('GET', '/me/verification', 200, body);
    await tester.pumpWidget(
      ProviderScope(overrides: h.overrides, child: const NovaApp()),
    );
    await settle(tester);
    final router = ProviderScope.containerOf(
      tester.element(find.byType(NovaApp)),
    ).read(routerProvider);
    unawaited(router.push<void>(AppRoutes.verification));
    await settle(tester);
    return h;
  }

  Finder field(String label) => find.widgetWithText(TextField, label);

  group('VerificationOverview', () {
    test('parses levels, request and appeal flags', () {
      final parsed = VerificationOverview.fromJson(
        overview(request: request()),
      );
      expect(parsed.levels.email, isTrue);
      expect(parsed.levels.phone, isFalse);
      expect(parsed.request?.status, 'REJECTED');
      expect(parsed.request?.canAppeal, isTrue);
      expect(parsed.request?.isAppeal, isFalse);
      expect(parsed.request?.id, 'req-1');
    });

    test('no request, and the older flat shape, still parse', () {
      expect(VerificationOverview.fromJson(overview()).request, isNull);
      expect(VerificationOverview.fromJson({}).request, isNull);
      final flat = VerificationOverview.fromJson({'status': 'approved'});
      expect(flat.request?.status, 'APPROVED');
    });
  });

  group('VerificationScreen', () {
    testWidgets('without a request shows the form and the levels', (
      tester,
    ) async {
      await open(tester, overview());
      expect(field('Full name'), findsOneWidget);
      expect(find.text('Email'), findsOneWidget);
      expect(find.text('Verified badge'), findsOneWidget);
      expect(find.text('Send appeal'), findsNothing);
    });

    testWidgets('a rejected request can be appealed with 10+ characters', (
      tester,
    ) async {
      final h = await open(tester, overview(request: request()));
      expect(find.textContaining('Not enough information'), findsOneWidget);
      expect(find.text('Appeal this decision'), findsOneWidget);

      await tester.enterText(field('Your appeal'), 'too short');
      await tester.tap(find.text('Send appeal'));
      await tester.pump();
      expect(find.text('Use at least 10 characters'), findsOneWidget);
      expect(
        h.http.requestsTo('POST', '/me/verification/req-1/appeal'),
        isEmpty,
      );

      h.http.onJson('POST', '/me/verification/req-1/appeal', 201, {});
      await tester.enterText(
        field('Your appeal'),
        '  I can share more links and documents.  ',
      );
      await tester.tap(find.text('Send appeal'));
      await settle(tester);

      expect(
        h.http.requestsTo('POST', '/me/verification/req-1/appeal').single.data,
        {'statement': 'I can share more links and documents.'},
      );
      expect(find.text('Appeal sent. We’ll review it soon.'), findsOneWidget);
    });

    testWidgets('a rejection that can no longer be appealed offers a new '
        'request', (tester) async {
      await open(tester, overview(request: request(canAppeal: false)));
      expect(find.text('Send appeal'), findsNothing);
      expect(field('Full name'), findsOneWidget);
    });

    testWidgets('a pending appeal is shown as under review', (tester) async {
      await open(
        tester,
        overview(request: request(status: 'PENDING', isAppeal: true)),
      );
      expect(find.text('Your appeal is being reviewed.'), findsOneWidget);
      expect(field('Full name'), findsNothing);
    });
  });
}
