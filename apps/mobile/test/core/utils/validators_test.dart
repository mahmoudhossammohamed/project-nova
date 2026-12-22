import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/utils/validators.dart';

void main() {
  group('Validators.email', () {
    test('accepts common addresses (trimmed)', () {
      for (final ok in [
        'ada@example.com',
        '  ada.l+nova@sub.example.co.uk ',
        "o'brien@example.org",
      ]) {
        expect(Validators.email(ok), isNull, reason: ok);
      }
    });

    test('rejects empty and malformed addresses', () {
      expect(Validators.email(null), FieldIssue.required);
      expect(Validators.email('   '), FieldIssue.required);
      for (final bad in ['ada', 'ada@', '@example.com', 'a@b', 'a b@c.com']) {
        expect(Validators.email(bad), FieldIssue.emailInvalid, reason: bad);
      }
      expect(
        Validators.email('${'a' * 250}@example.com'),
        FieldIssue.emailTooLong,
      );
    });
  });

  group('Validators.username (contract: 3–30, a-z 0-9 . _)', () {
    test('accepts valid handles', () {
      for (final ok in ['ada', 'ada_l', 'a.b.c', 'user_2025', 'x' * 30]) {
        expect(Validators.username(ok), isNull, reason: ok);
      }
    });

    test('rejects each rule with a specific issue', () {
      expect(Validators.username(''), FieldIssue.required);
      expect(Validators.username('ab'), FieldIssue.usernameTooShort);
      expect(Validators.username('a' * 31), FieldIssue.usernameTooLong);
      expect(Validators.username('Ada'), FieldIssue.usernameInvalidChars);
      expect(Validators.username('ada!'), FieldIssue.usernameInvalidChars);
      expect(Validators.username('ada-l'), FieldIssue.usernameInvalidChars);
      expect(Validators.username('.ada'), FieldIssue.usernameInvalidEdges);
      expect(Validators.username('ada_'), FieldIssue.usernameInvalidEdges);
      expect(Validators.username('a..b'), FieldIssue.usernameConsecutiveDots);
    });
  });

  group('Validators.password', () {
    test('requires length, a letter and a digit', () {
      expect(Validators.password(''), FieldIssue.required);
      expect(Validators.password('a1b2'), FieldIssue.passwordTooShort);
      expect(Validators.password('12345678'), FieldIssue.passwordNeedsLetter);
      expect(Validators.password('abcdefgh'), FieldIssue.passwordNeedsDigit);
      expect(Validators.password('a1' * 65), FieldIssue.passwordTooLong);
      expect(Validators.password('correct-horse-9'), isNull);
    });

    test('Arabic letters count as letters', () {
      expect(Validators.password('كلمةالسر123'), isNull);
    });

    test('confirmation must match', () {
      expect(Validators.confirmPassword('abc12345', ''), FieldIssue.required);
      expect(
        Validators.confirmPassword('abc12345', 'abc12346'),
        FieldIssue.passwordMismatch,
      );
      expect(Validators.confirmPassword('abc12345', 'abc12345'), isNull);
    });
  });

  group('misc fields', () {
    test('display name is optional but bounded', () {
      expect(Validators.displayName(null), isNull);
      expect(Validators.displayName('Ada'), isNull);
      expect(Validators.displayName('x' * 51), FieldIssue.displayNameTooLong);
    });

    test('identifier accepts email or username, required', () {
      expect(Validators.identifier(' '), FieldIssue.required);
      expect(Validators.identifier('ada'), isNull);
      expect(Validators.identifier('ada@example.com'), isNull);
    });
  });

  group('one-time codes and phone numbers', () {
    test('sixDigitCode accepts exactly six digits', () {
      expect(Validators.sixDigitCode(null), FieldIssue.required);
      expect(Validators.sixDigitCode('  '), FieldIssue.required);
      expect(Validators.sixDigitCode('12345'), FieldIssue.codeInvalid);
      expect(Validators.sixDigitCode('1234567'), FieldIssue.codeInvalid);
      expect(Validators.sixDigitCode('12a456'), FieldIssue.codeInvalid);
      expect(Validators.sixDigitCode(' 123456 '), isNull);
    });

    test('phone requires an international number, separators ignored', () {
      expect(Validators.phone(''), FieldIssue.required);
      expect(Validators.phone('01001234567'), FieldIssue.phoneInvalid);
      expect(Validators.phone('+0123456789'), FieldIssue.phoneInvalid);
      expect(Validators.phone('+12345'), FieldIssue.phoneInvalid);
      expect(Validators.phone('+201001234567'), isNull);
      expect(Validators.phone(' +20 (100) 123-4567 '), isNull);
      expect(
        Validators.normalizePhone(' +20 (100) 123-4567 '),
        '+201001234567',
      );
    });
  });

  group('evaluatePasswordStrength', () {
    test('orders typical passwords sensibly', () {
      expect(evaluatePasswordStrength(''), PasswordStrength.empty);
      expect(evaluatePasswordStrength('aaaaaaaa'), PasswordStrength.weak);
      expect(evaluatePasswordStrength('password1'), PasswordStrength.weak);
      expect(evaluatePasswordStrength('abcdefg1'), PasswordStrength.fair);
      expect(
        evaluatePasswordStrength('Correct-Horse-Battery-9'),
        PasswordStrength.strong,
      );
    });
  });
}
