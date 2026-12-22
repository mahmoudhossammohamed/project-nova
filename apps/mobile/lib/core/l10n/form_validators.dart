import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/utils/validators.dart';

/// Localised form-field validators for `TextFormField.validator`.
///
/// ```dart
/// final v = FormValidators(context.l10n);
/// NovaTextField(validator: v.email, ...);
/// ```
class FormValidators {
  /// Creates validators that speak [l10n]'s language.
  const FormValidators(this.l10n);

  /// The active localisations.
  final AppLocalizations l10n;

  /// Message for [issue].
  String messageFor(FieldIssue issue) => switch (issue) {
    FieldIssue.required => l10n.validationRequired,
    FieldIssue.emailInvalid => l10n.validationEmailInvalid,
    FieldIssue.emailTooLong => l10n.validationEmailTooLong,
    FieldIssue.usernameTooShort => l10n.validationUsernameTooShort(
      Validators.usernameMinLength,
    ),
    FieldIssue.usernameTooLong => l10n.validationUsernameTooLong(
      Validators.usernameMaxLength,
    ),
    FieldIssue.usernameInvalidChars => l10n.validationUsernameInvalidChars,
    FieldIssue.usernameInvalidEdges => l10n.validationUsernameInvalidEdges,
    FieldIssue.usernameConsecutiveDots =>
      l10n.validationUsernameConsecutiveDots,
    FieldIssue.passwordTooShort => l10n.validationPasswordTooShort(
      Validators.passwordMinLength,
    ),
    FieldIssue.passwordTooLong => l10n.validationPasswordTooLong(
      Validators.passwordMaxLength,
    ),
    FieldIssue.passwordNeedsLetter => l10n.validationPasswordNeedsLetter,
    FieldIssue.passwordNeedsDigit => l10n.validationPasswordNeedsDigit,
    FieldIssue.passwordMismatch => l10n.validationPasswordMismatch,
    FieldIssue.displayNameTooLong => l10n.validationDisplayNameTooLong(
      Validators.displayNameMaxLength,
    ),
    FieldIssue.codeInvalid => l10n.validationCodeInvalid,
    FieldIssue.phoneInvalid => l10n.validationPhoneInvalid,
  };

  String? _of(FieldIssue? issue) => issue == null ? null : messageFor(issue);

  /// Required non-blank value.
  String? required(String? value) => _of(Validators.required(value));

  /// Email address.
  String? email(String? value) => _of(Validators.email(value));

  /// Username (see [Validators.username]).
  String? username(String? value) => _of(Validators.username(value));

  /// Password rules.
  String? password(String? value) => _of(Validators.password(value));

  /// Optional display name.
  String? displayName(String? value) => _of(Validators.displayName(value));

  /// Login identifier (email or username).
  String? identifier(String? value) => _of(Validators.identifier(value));

  /// 6-digit authenticator / SMS code.
  String? sixDigitCode(String? value) => _of(Validators.sixDigitCode(value));

  /// International phone number (`+201001234567`).
  String? phone(String? value) => _of(Validators.phone(value));

  /// Validator checking that the value equals [password()].
  String? Function(String?) confirmPassword(String Function() password) =>
      (value) => _of(Validators.confirmPassword(password(), value));
}
