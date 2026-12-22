/// Reason a value failed client-side validation. Presentation maps each issue
/// to a localised message (`FormValidators` in `core/l10n/form_validators.dart`).
enum FieldIssue {
  required,
  emailInvalid,
  emailTooLong,
  usernameTooShort,
  usernameTooLong,
  usernameInvalidChars,
  usernameInvalidEdges,
  usernameConsecutiveDots,
  passwordTooShort,
  passwordTooLong,
  passwordNeedsLetter,
  passwordNeedsDigit,
  passwordMismatch,
  displayNameTooLong,
  codeInvalid,
  phoneInvalid,
}

/// Pure validators mirroring the API rules (`API_CONTRACT.md` §1
/// "Password / identity rules"). The server stays authoritative; these only
/// give instant feedback.
abstract final class Validators {
  /// Max length of an email address.
  static const emailMaxLength = 254;

  /// Username length bounds.
  static const usernameMinLength = 3;
  static const usernameMaxLength = 30;

  /// Password length bounds.
  static const passwordMinLength = 8;
  static const passwordMaxLength = 128;

  /// Max display-name length accepted by the UI.
  static const displayNameMaxLength = 50;

  static final _email = RegExp(
    r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@"
    r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?'
    r'(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$',
  );
  static final _usernameChars = RegExp(r'^[a-z0-9._]+$');
  static final _usernameEdge = RegExp(r'^[._]|[._]$');
  static final _letter = RegExp(r'\p{L}', unicode: true);
  static final _digit = RegExp('[0-9]');
  static final _sixDigits = RegExp(r'^\d{6}$');
  static final _phoneSeparators = RegExp(r'[\s\-().]');
  static final _e164 = RegExp(r'^\+[1-9]\d{6,14}$');

  /// A 6-digit one-time/authenticator code (surrounding spaces ignored).
  static FieldIssue? sixDigitCode(String? value) {
    final code = value?.trim() ?? '';
    if (code.isEmpty) return FieldIssue.required;
    return _sixDigits.hasMatch(code) ? null : FieldIssue.codeInvalid;
  }

  /// An international (E.164) phone number; spaces, dashes and brackets are
  /// ignored like the server does.
  static FieldIssue? phone(String? value) {
    final phone = value?.trim() ?? '';
    if (phone.isEmpty) return FieldIssue.required;
    return _e164.hasMatch(normalizePhone(phone))
        ? null
        : FieldIssue.phoneInvalid;
  }

  /// Removes the cosmetic separators of a phone number.
  static String normalizePhone(String value) =>
      value.trim().replaceAll(_phoneSeparators, '');

  /// Non-blank.
  static FieldIssue? required(String? value) =>
      value == null || value.trim().isEmpty ? FieldIssue.required : null;

  /// Valid, ≤ 254-char email address (trimmed).
  static FieldIssue? email(String? value) {
    final email = value?.trim() ?? '';
    if (email.isEmpty) return FieldIssue.required;
    if (email.length > emailMaxLength) return FieldIssue.emailTooLong;
    return _email.hasMatch(email) ? null : FieldIssue.emailInvalid;
  }

  /// `^[a-z0-9._]{3,30}$`, no leading/trailing `.`/`_`, no `..`.
  static FieldIssue? username(String? value) {
    final username = value?.trim() ?? '';
    if (username.isEmpty) return FieldIssue.required;
    if (username.length < usernameMinLength) return FieldIssue.usernameTooShort;
    if (username.length > usernameMaxLength) return FieldIssue.usernameTooLong;
    if (!_usernameChars.hasMatch(username)) {
      return FieldIssue.usernameInvalidChars;
    }
    if (_usernameEdge.hasMatch(username)) {
      return FieldIssue.usernameInvalidEdges;
    }
    if (username.contains('..')) return FieldIssue.usernameConsecutiveDots;
    return null;
  }

  /// 8–128 chars with at least one letter and one digit.
  static FieldIssue? password(String? value) {
    final password = value ?? '';
    if (password.isEmpty) return FieldIssue.required;
    if (password.length < passwordMinLength) return FieldIssue.passwordTooShort;
    if (password.length > passwordMaxLength) return FieldIssue.passwordTooLong;
    if (!_letter.hasMatch(password)) return FieldIssue.passwordNeedsLetter;
    if (!_digit.hasMatch(password)) return FieldIssue.passwordNeedsDigit;
    return null;
  }

  /// [confirmation] must equal [password].
  static FieldIssue? confirmPassword(String? password, String? confirmation) {
    if (confirmation == null || confirmation.isEmpty) {
      return FieldIssue.required;
    }
    return password == confirmation ? null : FieldIssue.passwordMismatch;
  }

  /// Optional display name.
  static FieldIssue? displayName(String? value) {
    final name = value?.trim() ?? '';
    return name.length > displayNameMaxLength
        ? FieldIssue.displayNameTooLong
        : null;
  }

  /// Login identifier: any non-blank email/username (the server decides).
  static FieldIssue? identifier(String? value) {
    final identifier = value?.trim() ?? '';
    if (identifier.isEmpty) return FieldIssue.required;
    return identifier.length > emailMaxLength ? FieldIssue.emailTooLong : null;
  }
}

/// Coarse password quality used by the strength hint (not a security gate).
enum PasswordStrength { empty, weak, fair, good, strong }

/// Heuristic strength estimate: length and character-class variety, with
/// penalties for trivial patterns.
PasswordStrength evaluatePasswordStrength(String password) {
  if (password.isEmpty) return PasswordStrength.empty;

  var score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (password.length >= 16) score++;
  if (RegExp('[a-z]').hasMatch(password) &&
      RegExp('[A-Z]').hasMatch(password)) {
    score++;
  }
  if (RegExp('[0-9]').hasMatch(password)) score++;
  if (RegExp(r'[^A-Za-z0-9]').hasMatch(password)) score++;

  final unique = password.split('').toSet().length;
  if (unique <= 3) score -= 2;
  if (RegExp(r'^(.)\1+$').hasMatch(password)) score = 0;
  if (RegExp(
    '^(password|12345678|qwertyui|11111111)',
    caseSensitive: false,
  ).hasMatch(password)) {
    score = 0;
  }

  if (score <= 1) return PasswordStrength.weak;
  if (score == 2 || score == 3) return PasswordStrength.fair;
  if (score == 4) return PasswordStrength.good;
  return PasswordStrength.strong;
}
