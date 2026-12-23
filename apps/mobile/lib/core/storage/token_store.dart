import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Access + refresh token pair of the signed-in session.
@immutable
class TokenPair {
  /// Creates a token pair.
  const TokenPair({
    required this.accessToken,
    required this.refreshToken,
    this.accessTokenExpiresAt,
  });

  /// Builds a pair from the `AuthTokens` JSON of the API
  /// (`{ accessToken, refreshToken, expiresIn, tokenType }`).
  ///
  /// Throws a [FormatException] when mandatory fields are missing.
  factory TokenPair.fromApiJson(Map<String, Object?> json, {DateTime? now}) {
    final access = json['accessToken'];
    final refresh = json['refreshToken'];
    if (access is! String || refresh is! String) {
      throw const FormatException('Missing tokens in auth response');
    }
    final expiresIn = json['expiresIn'];
    return TokenPair(
      accessToken: access,
      refreshToken: refresh,
      accessTokenExpiresAt: expiresIn is num
          ? (now ?? DateTime.now()).add(Duration(seconds: expiresIn.toInt()))
          : null,
    );
  }

  /// Decodes the persisted JSON blob; returns `null` when it is malformed.
  static TokenPair? tryDecode(String? raw) {
    if (raw == null || raw.isEmpty) return null;
    try {
      final json = jsonDecode(raw);
      if (json is! Map<String, Object?>) return null;
      final access = json['accessToken'];
      final refresh = json['refreshToken'];
      if (access is! String || refresh is! String) return null;
      final expires = json['accessTokenExpiresAt'];
      return TokenPair(
        accessToken: access,
        refreshToken: refresh,
        accessTokenExpiresAt: expires is String
            ? DateTime.tryParse(expires)
            : null,
      );
    } on FormatException {
      return null;
    }
  }

  /// Short-lived JWT sent as `Authorization: Bearer`.
  final String accessToken;

  /// Opaque rotating refresh token (single use).
  final String refreshToken;

  /// Absolute expiry of [accessToken] (informational; refresh is reactive).
  final DateTime? accessTokenExpiresAt;

  /// The account this session belongs to: the `sub` claim of [accessToken].
  /// Read only to keep saved data with its owner – what the token may do is
  /// still decided by the server. `null` when the token is not a JWT.
  String? get accountId {
    final parts = accessToken.split('.');
    if (parts.length != 3) return null;
    try {
      final claims = jsonDecode(
        utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))),
      );
      final subject = claims is Map ? claims['sub'] : null;
      return subject is String && subject.isNotEmpty ? subject : null;
    } on FormatException {
      return null;
    }
  }

  /// Serialises to the JSON blob kept in secure storage.
  String encode() => jsonEncode({
    'accessToken': accessToken,
    'refreshToken': refreshToken,
    'accessTokenExpiresAt': accessTokenExpiresAt?.toIso8601String(),
  });

  @override
  bool operator ==(Object other) =>
      other is TokenPair &&
      other.accessToken == accessToken &&
      other.refreshToken == refreshToken &&
      other.accessTokenExpiresAt == accessTokenExpiresAt;

  @override
  int get hashCode =>
      Object.hash(accessToken, refreshToken, accessTokenExpiresAt);

  /// Never prints the secrets.
  @override
  String toString() => 'TokenPair(***)';
}

/// Persistence for the session tokens.
///
/// Production: [SecureTokenStore] (Keychain / Android Keystore). Tests:
/// [InMemoryTokenStore].
abstract interface class TokenStore {
  /// The stored tokens, or `null` when signed out / unreadable.
  Future<TokenPair?> read();

  /// Replaces the stored tokens.
  Future<void> write(TokenPair tokens);

  /// Removes everything this store holds.
  Future<void> clear();
}

/// [TokenStore] backed by `flutter_secure_storage`.
class SecureTokenStore implements TokenStore {
  /// Creates the store; inject [storage] in tests.
  SecureTokenStore({FlutterSecureStorage? storage})
    : _storage =
          storage ??
          const FlutterSecureStorage(
            iOptions: IOSOptions(
              accessibility: KeychainAccessibility.first_unlock_this_device,
            ),
          );

  static const _key = 'nova.session.tokens';
  final FlutterSecureStorage _storage;

  @override
  Future<TokenPair?> read() async {
    try {
      return TokenPair.tryDecode(await _storage.read(key: _key));
    } on Object {
      // A corrupted keystore entry must not brick the app: treat as signed out.
      await clear();
      return null;
    }
  }

  @override
  Future<void> write(TokenPair tokens) =>
      _storage.write(key: _key, value: tokens.encode());

  @override
  Future<void> clear() async {
    try {
      await _storage.deleteAll();
    } on Object {
      // Best effort: nothing else can be done if the keystore is unavailable.
    }
  }
}

/// Volatile [TokenStore] for tests and previews.
class InMemoryTokenStore implements TokenStore {
  /// Creates the store, optionally pre-seeded with [initial].
  InMemoryTokenStore([this._tokens]);

  TokenPair? _tokens;

  /// Number of `write` calls (assertions in tests).
  int writeCount = 0;

  @override
  Future<TokenPair?> read() async => _tokens;

  @override
  Future<void> write(TokenPair tokens) async {
    writeCount++;
    _tokens = tokens;
  }

  @override
  Future<void> clear() async => _tokens = null;
}
