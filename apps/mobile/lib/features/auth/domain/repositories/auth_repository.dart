import 'package:nova_app/features/auth/domain/entities/auth_models.dart';
import 'package:nova_app/features/auth/domain/entities/social_provider.dart';
import 'package:nova_app/shared/models/me_view.dart';
import 'package:nova_app/shared/models/reauth.dart';

/// Authentication & account operations (`/auth/*`, `/me`, `/me/delete`).
///
/// Implementations persist/clear the session tokens themselves; callers only
/// deal with domain objects. Every method throws an `AppFailure` on error.
abstract interface class AuthRepository {
  /// `POST /auth/login` with an email **or** username [identifier].
  ///
  /// An account with two-step verification fails with a
  /// `401 MFA_REQUIRED` `UnauthorizedFailure` (no session is created);
  /// repeat the call with the user's [secondFactor].
  Future<MeView> login({
    required String identifier,
    required String password,
    String? deviceName,
    SecondFactor? secondFactor,
  });

  /// `GET /auth/oauth/providers`: social providers enabled on the server.
  Future<List<SocialProvider>> oauthProviders();

  /// `POST /auth/oauth/:provider`: signs in (or up) with an ID token obtained
  /// from the provider's platform SDK and stores the session. Pass the
  /// [nonce] that was sent to the provider; supply [secondFactor] after an
  /// `MFA_REQUIRED` failure.
  Future<MeView> oauthLogin({
    required SocialProvider provider,
    required String idToken,
    String? nonce,
    String? deviceName,
    SecondFactor? secondFactor,
  });

  /// `POST /auth/register`; also signs the user in.
  Future<MeView> register({
    required String email,
    required String username,
    required String password,
    String? displayName,
  });

  /// Restores the stored session: `null` when signed out, otherwise the
  /// fresh `GET /me`. Network errors propagate so the caller can offer a retry
  /// (the stored session is kept).
  Future<MeView?> restoreSession();

  /// The profile saved on this device for the stored session's account, so
  /// the app can open before `GET /me` answers; `null` when there is none.
  Future<MeView?> savedUser();

  /// Saves [user] for [savedUser]. Suspended, banned and closing accounts are
  /// never saved: their saved data is deleted instead.
  Future<void> saveUser(MeView user);

  /// Deletes everything saved for the account (profile, first feed page).
  Future<void> clearSavedData();

  /// `GET /me`.
  Future<MeView> fetchMe();

  /// `POST /auth/logout`; the local session is wiped even if the call fails.
  Future<void> logout();

  /// `POST /auth/logout-all` (revokes every device); wipes the local session.
  Future<void> logoutAll();

  /// Wipes the local session without calling the API (expired session).
  Future<void> clearLocalSession();

  /// `POST /auth/forgot-password` (always succeeds to avoid enumeration).
  Future<void> forgotPassword({required String email});

  /// `POST /auth/reset-password`.
  Future<void> resetPassword({
    required String token,
    required String newPassword,
  });

  /// `POST /auth/verify-email`.
  Future<void> verifyEmail({required String token});

  /// `POST /auth/resend-verification`.
  Future<void> resendVerification();

  /// `GET /auth/username-available`.
  Future<UsernameAvailability> checkUsername(String username);

  /// `POST /me/delete`: schedules deletion after the grace period and
  /// returns when it will be executed. The server revokes all sessions.
  ///
  /// [password] may be empty/`null` for accounts created through social
  /// sign-in (then send [secondFactor] or, without MFA, [emailCode]).
  Future<DateTime> deleteAccount({
    String? password,
    SecondFactor? secondFactor,
    String? emailCode,
  });
}
