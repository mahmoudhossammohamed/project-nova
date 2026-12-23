import 'dart:convert';

import 'package:nova_app/core/storage/token_store.dart';

/// Minimal valid `MeView` JSON (contract §2); everything else defaults.
Map<String, Object?> meJson({
  String id = 'user-1',
  String email = 'ada@example.com',
  String username = 'ada',
  String displayName = 'Ada Lovelace',
  String status = 'ACTIVE',
  bool emailVerified = true,
  bool phoneVerified = false,
  String? phoneMasked,
  bool mfaEnabled = false,
  String accountType = 'PERSONAL',
  String role = 'USER',
  bool isVerified = false,
  String? bio = 'Analytical engines.',
  Map<String, Object?>? counts,
  String? deletionScheduledAt,
  Map<String, Object?> settings = const {},
}) => {
  'id': id,
  'email': email,
  'username': username,
  'role': role,
  'status': status,
  'emailVerified': emailVerified,
  'phoneVerified': phoneVerified,
  'phoneMasked': phoneMasked,
  'mfaEnabled': mfaEnabled,
  'accountType': accountType,
  'isPrivate': false,
  'isVerified': isVerified,
  'profile': {'displayName': displayName, 'bio': bio},
  'settings': settings,
  'counts':
      counts ??
      {'followers': 1200, 'following': 34, 'videos': 5, 'likesReceived': 15300},
  'deletionScheduledAt': deletionScheduledAt,
  'createdAt': '2025-01-01T00:00:00.000Z',
};

/// `AuthTokens` JSON.
Map<String, Object?> tokensJson({
  String access = 'access-1',
  String refresh = 'refresh-1',
}) => {
  'accessToken': access,
  'refreshToken': refresh,
  'expiresIn': 900,
  'tokenType': 'Bearer',
};

/// `AuthResponse` JSON.
Map<String, Object?> authResponseJson({
  Map<String, Object?>? user,
  String access = 'access-1',
  String refresh = 'refresh-1',
}) => {
  'user': user ?? meJson(),
  'tokens': tokensJson(access: access, refresh: refresh),
};

/// A signed-in session's tokens.
const seededTokens = TokenPair(
  accessToken: 'access-0',
  refreshToken: 'refresh-0',
);

/// An access token shaped like the API's JWT for [userId] (the app only reads
/// `sub`; [nonce] tells tokens of one user apart).
String fakeJwt(String userId, [String nonce = '0']) {
  final claims = jsonEncode({'sub': userId, 'n': nonce});
  return 'header.${base64Url.encode(utf8.encode(claims))}.signature';
}

/// A stored session of [userId].
TokenPair sessionOf(String userId) =>
    TokenPair(accessToken: fakeJwt(userId), refreshToken: 'refresh-$userId');

/// A document as `AccountSnapshot` saves it for [userId].
String savedDocument(
  String userId,
  Map<String, Object?> data, {
  Duration age = Duration.zero,
}) => jsonEncode({
  'account': userId,
  'savedAt': DateTime.now().subtract(age).toUtc().toIso8601String(),
  'data': data,
});

/// A published, playable `VideoView` JSON.
Map<String, Object?> videoJson(String id, {String? mp4Url}) => {
  'id': id,
  'author': {'id': 'author-$id', 'username': 'u$id', 'displayName': 'U $id'},
  'caption': 'Caption $id',
  'playback': {'mp4Url': mp4Url ?? 'https://cdn.test/$id.mp4'},
  'viewer': <String, Object?>{},
  'isPublished': true,
  'processingStatus': 'READY',
};
