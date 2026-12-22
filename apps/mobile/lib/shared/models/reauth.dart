/// A second authentication factor sent with sign-in and sensitive actions:
/// either a 6-digit authenticator code (`mfaCode`) or a single-use recovery
/// code (`recoveryCode`) – never both.
///
/// The value is only held in memory for the duration of a request; it is
/// never persisted or logged.
class SecondFactor {
  const SecondFactor._({this.mfaCode, this.recoveryCode});

  /// An authenticator (TOTP) code; surrounding whitespace is dropped.
  factory SecondFactor.code(String code) =>
      SecondFactor._(mfaCode: code.trim());

  /// A single-use recovery code; surrounding whitespace is dropped.
  factory SecondFactor.recovery(String code) =>
      SecondFactor._(recoveryCode: code.trim());

  /// The authenticator code, when that is the chosen factor.
  final String? mfaCode;

  /// The recovery code, when that is the chosen factor.
  final String? recoveryCode;

  /// Request-body fields (`mfaCode` or `recoveryCode`).
  Map<String, Object?> toJson() => {
    if (mfaCode != null && mfaCode!.isNotEmpty) 'mfaCode': mfaCode,
    if (recoveryCode != null && recoveryCode!.isNotEmpty)
      'recoveryCode': recoveryCode,
  };
}

/// Re-authentication for sensitive actions (delete account, change e-mail,
/// MFA changes): the current password and, when the account has two-step
/// verification, a [SecondFactor].
///
/// Accounts created through social sign-in have no password, so [password]
/// may be absent or empty – it is then left out of the request entirely.
class Reauth {
  /// Creates the credentials.
  const Reauth({this.password, this.secondFactor, this.emailCode});

  /// The current password; empty/`null` for accounts without one.
  final String? password;

  /// The second factor, if the account has one.
  final SecondFactor? secondFactor;

  /// Current-inbox code for a passwordless account without MFA.
  final String? emailCode;

  /// Request-body fields; omits an empty password.
  Map<String, Object?> toJson() => {
    if (password != null && password!.isNotEmpty) 'password': password,
    if (emailCode != null && emailCode!.isNotEmpty) 'emailCode': emailCode,
    ...?secondFactor?.toJson(),
  };
}
