import 'package:flutter/foundation.dart';
import 'package:nova_app/shared/models/me_view.dart';

/// Why the user is signed out (shown once on the login screen).
enum SignedOutReason {
  /// Regular sign-out or first launch: nothing to explain.
  none,

  /// Tokens could not be refreshed; the user must sign in again.
  sessionExpired,

  /// The account was just scheduled for deletion.
  deletionScheduled,
}

/// Authentication state of the app.
sealed class AuthState {
  const AuthState();
}

/// The stored session has not been checked yet (splash).
@immutable
final class AuthUnknown extends AuthState {
  /// Creates the state.
  const AuthUnknown();

  @override
  bool operator ==(Object other) => other is AuthUnknown;

  @override
  int get hashCode => (AuthUnknown).hashCode;
}

/// No valid session.
@immutable
final class AuthUnauthenticated extends AuthState {
  /// Creates the state.
  const AuthUnauthenticated({
    this.reason = SignedOutReason.none,
    this.deletionScheduledAt,
  });

  /// What the login screen should mention, if anything.
  final SignedOutReason reason;

  /// When the account will be purged ([SignedOutReason.deletionScheduled]).
  final DateTime? deletionScheduledAt;

  @override
  bool operator ==(Object other) =>
      other is AuthUnauthenticated &&
      other.reason == reason &&
      other.deletionScheduledAt == deletionScheduledAt;

  @override
  int get hashCode => Object.hash(reason, deletionScheduledAt);
}

/// A signed-in user.
@immutable
final class AuthAuthenticated extends AuthState {
  /// Creates the state.
  const AuthAuthenticated(this.user, {this.confirmed = true});

  /// The latest known `GET /me` payload.
  final MeView user;

  /// `false` while [user] is the profile saved on this device and the server
  /// has not answered yet since the app started.
  final bool confirmed;

  @override
  bool operator ==(Object other) =>
      other is AuthAuthenticated &&
      other.user == user &&
      other.confirmed == confirmed;

  @override
  int get hashCode => Object.hash(user, confirmed);
}
