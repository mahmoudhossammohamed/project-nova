import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/app/router/auth_redirect.dart';
import 'package:nova_app/core/routing/deep_link_mapper.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/features/auth/domain/entities/auth_state.dart';
import 'package:nova_app/shared/models/me_view.dart';

import '../../support/fixtures.dart';

void main() {
  final user = AuthAuthenticated(MeView.fromJson(meJson()));
  final suspended = AuthAuthenticated(
    MeView.fromJson(meJson(status: 'SUSPENDED')),
  );
  const signedOut = AuthUnauthenticated();

  String? redirect(
    AuthState auth,
    String location, {
    bool onboardingSeen = true,
  }) => resolveAuthRedirect(
    auth: auth,
    uri: Uri.parse(location),
    onboardingSeen: onboardingSeen,
  );

  group('while the session is being restored', () {
    test('everything waits on the splash, remembering the target', () {
      expect(redirect(const AuthUnknown(), '/splash'), isNull);
      expect(redirect(const AuthUnknown(), '/'), '/splash');
      expect(
        redirect(const AuthUnknown(), '/u/ada'),
        '/splash?from=%2Fu%2Fada',
      );
    });
  });

  group('signed out', () {
    test('first launch shows onboarding', () {
      expect(
        redirect(signedOut, '/splash', onboardingSeen: false),
        '/onboarding',
      );
      expect(
        redirect(signedOut, '/login', onboardingSeen: false),
        '/onboarding',
      );
      expect(redirect(signedOut, '/onboarding', onboardingSeen: false), isNull);
    });

    test('token deep links work before onboarding', () {
      for (final link in [
        '/reset-password?token=abc',
        '/verify-email?token=abc',
      ]) {
        expect(redirect(signedOut, link, onboardingSeen: false), isNull);
      }
    });

    test('then login; public screens stay reachable', () {
      expect(redirect(signedOut, '/splash'), '/login');
      expect(redirect(signedOut, '/onboarding'), '/login');
      for (final path in [
        '/login',
        '/register',
        '/forgot-password',
        '/reset-password?token=x',
        '/verify-email?token=x',
        '/not-found',
      ]) {
        expect(redirect(signedOut, path), isNull, reason: path);
      }
    });

    test('protected locations bounce to login and remember where to go', () {
      expect(redirect(signedOut, '/home'), '/login?from=%2Fhome');
      expect(
        redirect(signedOut, '/v/123?t=5'),
        '/login?from=%2Fv%2F123%3Ft%3D5',
      );
      expect(redirect(signedOut, '/settings'), '/login?from=%2Fsettings');
    });

    test('the return target is only kept when it is an internal path', () {
      expect(
        redirect(signedOut, '/splash?from=https://evil.example'),
        '/login',
      );
      expect(redirect(signedOut, '/splash?from=//evil.example'), '/login');
    });
  });

  group('signed in', () {
    test('entry screens forward to the app (or the remembered target)', () {
      expect(redirect(user, '/'), '/home');
      expect(redirect(user, '/splash'), '/home');
      expect(redirect(user, '/login'), '/home');
      expect(redirect(user, '/splash?from=%2Fu%2Fada'), '/u/ada');
      expect(redirect(user, '/login?from=%2Flogin'), '/home');
      expect(redirect(user, '/login?from=https%3A%2F%2Fevil.example'), '/home');
    });

    test('app routes and token links are not touched', () {
      for (final path in [
        '/home',
        '/profile',
        '/u/ada',
        '/settings',
        '/create',
      ]) {
        expect(redirect(user, path), isNull, reason: path);
      }
      expect(redirect(user, '/verify-email?token=abc'), isNull);
      expect(redirect(user, '/reset-password?token=abc'), isNull);
    });

    test('the restricted screen is for restricted accounts only', () {
      expect(redirect(user, '/account-restricted'), '/home');
    });
  });

  group('restricted (suspended/banned) accounts', () {
    test('are confined to the status and delete-account screens', () {
      expect(redirect(suspended, '/home'), '/account-restricted');
      expect(redirect(suspended, '/u/ada'), '/account-restricted');
      expect(redirect(suspended, '/account-restricted'), isNull);
      expect(redirect(suspended, '/settings/delete-account'), isNull);
    });
  });

  group('read-only accounts (PENDING_VERIFICATION / RESTRICTED)', () {
    final pending = AuthAuthenticated(
      MeView.fromJson(meJson(status: 'PENDING_VERIFICATION')),
    );
    final readOnly = AuthAuthenticated(
      MeView.fromJson(meJson(status: 'RESTRICTED')),
    );

    test('an unverified account lands on verify-email after signing in', () {
      expect(redirect(pending, '/login'), '/verify-email');
      expect(redirect(pending, '/'), '/verify-email');
      expect(
        redirect(pending, '/login?from=%2Fu%2Fada'),
        '/verify-email?from=%2Fu%2Fada',
      );
    });

    test('but may browse everywhere (read-only, not confined)', () {
      expect(redirect(pending, '/home'), isNull);
      expect(redirect(pending, '/u/ada'), isNull);
      expect(redirect(pending, '/verify-email'), isNull);
      expect(redirect(pending, '/settings/security'), isNull);
    });

    test('a staff-restricted account is not confined either', () {
      expect(redirect(readOnly, '/home'), isNull);
      expect(redirect(readOnly, '/settings'), isNull);
      expect(redirect(readOnly, '/login'), '/home');
      expect(redirect(readOnly, '/account-restricted'), '/home');
    });
  });

  group('DeepLinkMapper', () {
    const mapper = DeepLinkMapper();

    String? map(String url) => mapper.map(Uri.parse(url));

    test('custom scheme links (host = first segment)', () {
      expect(map('nova://u/ada'), '/u/ada');
      expect(map('nova://v/abc123'), '/v/abc123');
      expect(map('nova://p/xyz'), '/p/xyz');
      expect(
        map('nova://reset-password?token=t0k'),
        '/reset-password?token=t0k',
      );
      expect(map('nova://verify-email?token=t0k'), '/verify-email?token=t0k');
      expect(map('nova://'), '/home');
    });

    test('https links use their path', () {
      expect(map('https://nova.example/u/ada'), '/u/ada');
      expect(map('https://nova.example/v/42'), '/v/42');
      expect(
        map('https://nova.example/reset-password?token=t0k'),
        '/reset-password?token=t0k',
      );
    });

    test('token links without a token still open the screen', () {
      expect(map('nova://reset-password'), '/reset-password');
      expect(map('nova://verify-email'), '/verify-email');
    });

    test('usernames/ids are encoded; unknown links are rejected', () {
      expect(map('nova://u/a%20b'), '/u/a%20b');
      expect(map('nova://settings'), isNull);
      expect(map('nova://u'), isNull);
      expect(map('nova://u/a/b'), isNull);
      expect(map('ftp://nova.example/u/ada'), isNull);
    });

    test('a custom scheme is configurable and others are ignored', () {
      const custom = DeepLinkMapper(scheme: 'acme');
      expect(custom.map(Uri.parse('acme://u/ada')), '/u/ada');
      expect(custom.map(Uri.parse('nova://u/ada')), isNull);
    });

    test('internal paths pass through', () {
      expect(mapper.isExternal(Uri.parse('/u/ada')), isFalse);
      expect(map('/u/ada'), '/u/ada');
    });
  });

  group('AppRoutes', () {
    test('builders encode and guard against open redirects', () {
      expect(AppRoutes.user('a b'), '/u/a%20b');
      expect(AppRoutes.isSafeInternalLocation('/home'), isTrue);
      for (final bad in [
        null,
        '',
        'home',
        '//evil.example',
        'https://evil.example',
        r'/\evil',
      ]) {
        expect(AppRoutes.isSafeInternalLocation(bad), isFalse, reason: '$bad');
      }
    });
  });
}
