import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:nova_app/core/storage/token_store.dart';
import 'package:nova_app/shared/models/me_view.dart';

part 'auth_models.freezed.dart';
part 'auth_models.g.dart';

/// `AuthTokens` (contract §2): `{ accessToken, refreshToken, expiresIn, tokenType }`.
@freezed
abstract class AuthTokens with _$AuthTokens {
  /// Creates tokens.
  const factory AuthTokens({
    required String accessToken,
    required String refreshToken,
    required int expiresIn,
    @Default('Bearer') String tokenType,
  }) = _AuthTokens;

  const AuthTokens._();

  /// Decodes the API JSON.
  factory AuthTokens.fromJson(Map<String, dynamic> json) =>
      _$AuthTokensFromJson(json);

  /// Never prints the secrets (this value may end up in a log or crash report).
  @override
  String toString() => 'AuthTokens(***)';

  /// The persisted representation (with an absolute expiry).
  TokenPair toTokenPair({DateTime? now}) => TokenPair(
    accessToken: accessToken,
    refreshToken: refreshToken,
    accessTokenExpiresAt: (now ?? DateTime.now()).add(
      Duration(seconds: expiresIn),
    ),
  );
}

/// `AuthResponse` (contract §2): the user plus fresh tokens.
@freezed
abstract class AuthResponse with _$AuthResponse {
  /// Creates a response.
  const factory AuthResponse({
    required MeView user,
    required AuthTokens tokens,
  }) = _AuthResponse;

  /// Decodes the API JSON.
  factory AuthResponse.fromJson(Map<String, dynamic> json) =>
      _$AuthResponseFromJson(json);
}

/// `GET /auth/username-available`.
@freezed
abstract class UsernameAvailability with _$UsernameAvailability {
  /// Creates the result; [reason] explains an unavailable name.
  const factory UsernameAvailability({
    required bool available,
    String? reason,
  }) = _UsernameAvailability;

  /// Decodes the API JSON.
  factory UsernameAvailability.fromJson(Map<String, dynamic> json) =>
      _$UsernameAvailabilityFromJson(json);
}
