/// `GET /auth/mfa`.
class MfaStatus {
  /// Creates a status.
  const MfaStatus({required this.enabled, this.recoveryCodesRemaining = 0});

  /// Decodes the API JSON.
  factory MfaStatus.fromJson(Map<String, dynamic> json) => MfaStatus(
    enabled: json['enabled'] == true,
    recoveryCodesRemaining:
        (json['recoveryCodesRemaining'] as num?)?.toInt() ?? 0,
  );

  /// A TOTP second factor is enrolled.
  final bool enabled;

  /// Unused recovery codes left (0 when two-step verification is off).
  final int recoveryCodesRemaining;
}

/// `POST /auth/mfa/setup`: a pending authenticator secret.
///
/// The secret is sensitive: it is only held by the enrolment screen, shown for
/// manual entry and deliberately kept out of [toString] so it can never end
/// up in a log line.
class MfaSetup {
  /// Creates a setup payload.
  const MfaSetup({
    required this.secret,
    required this.otpauthUri,
    required this.issuer,
    required this.accountName,
  });

  /// Decodes the API JSON.
  factory MfaSetup.fromJson(Map<String, dynamic> json) => MfaSetup(
    secret: json['secret'] as String,
    otpauthUri: json['otpauthUri'] as String,
    issuer: (json['issuer'] as String?) ?? '',
    accountName: (json['accountName'] as String?) ?? '',
  );

  /// Base32 shared secret for manual entry.
  final String secret;

  /// `otpauth://totp/...` URI (would be rendered as a QR code).
  final String otpauthUri;

  /// Service name shown in the authenticator app.
  final String issuer;

  /// Account label shown in the authenticator app.
  final String accountName;

  /// The secret in groups of four characters (`ABCD EFGH …`) for reading.
  String get groupedSecret {
    final clean = secret.replaceAll(RegExp(r'\s'), '');
    final groups = <String>[
      for (var i = 0; i < clean.length; i += 4)
        clean.substring(i, i + 4 > clean.length ? clean.length : i + 4),
    ];
    return groups.join(' ');
  }

  @override
  String toString() => 'MfaSetup(issuer: $issuer, secret: <redacted>)';
}

/// `POST /auth/phone/request` → 202.
class PhoneCodeRequest {
  /// Creates the result.
  const PhoneCodeRequest({
    required this.expiresInSeconds,
    required this.resendAfterSeconds,
  });

  /// Decodes the API JSON.
  factory PhoneCodeRequest.fromJson(Map<String, dynamic> json) =>
      PhoneCodeRequest(
        expiresInSeconds: (json['expiresInSeconds'] as num?)?.toInt() ?? 300,
        resendAfterSeconds: (json['resendAfterSeconds'] as num?)?.toInt() ?? 60,
      );

  /// Seconds the code stays valid.
  final int expiresInSeconds;

  /// Seconds until another code may be requested.
  final int resendAfterSeconds;
}
