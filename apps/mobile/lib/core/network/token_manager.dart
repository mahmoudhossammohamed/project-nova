import 'dart:async';

import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/storage/token_store.dart';

/// Why the session needs the user's attention.
enum SessionEvent {
  /// The refresh token was rejected (expired, revoked, reuse detected): the
  /// local session was wiped and the user must sign in again.
  expired,

  /// The API reported a suspended/banned account (`ACCOUNT_SUSPENDED` /
  /// `ACCOUNT_BANNED`); the session is kept but the UI must re-check `/me`.
  restricted,

  /// A write was rejected with `ACCOUNT_PENDING_VERIFICATION` or
  /// `ACCOUNT_RESTRICTED`: the session is fine, but the cached account
  /// status is stale and `/me` must be re-fetched.
  accountStateChanged,
}

/// Performs `POST /auth/refresh`. Supplied by the auth feature so `core`
/// stays independent of feature code.
typedef TokenRefresher = Future<TokenPair> Function(String refreshToken);

/// In-memory cache + single-flight refresh on top of a [TokenStore].
///
/// * Reads hit the cache, never secure storage, after the first load.
/// * [refreshAfterUnauthorized] guarantees **one** `/auth/refresh` call no
///   matter how many requests got a 401 concurrently (refresh tokens are
///   single-use, a second parallel call would trigger reuse detection).
/// * Only a *definitive* rejection wipes the session; offline/timeout/5xx
///   keep the tokens so a flaky network never logs the user out.
class TokenManager {
  /// Creates a manager; [refresher] performs the network call.
  TokenManager(this._store, {required this._refresher});

  final TokenStore _store;
  final TokenRefresher _refresher;
  final StreamController<SessionEvent> _events =
      StreamController<SessionEvent>.broadcast();

  TokenPair? _cache;
  bool _loaded = false;
  Future<TokenPair>? _inFlightRefresh;
  int _inFlightGeneration = 0;
  int _generation = 0;

  /// Session lifecycle notifications (see [SessionEvent]).
  Stream<SessionEvent> get events => _events.stream;

  /// Changes when the session is replaced or ended (not when it is merely
  /// refreshed), so late answers for an earlier session can be dropped.
  int get generation => _generation;

  /// The current tokens, or `null` when signed out.
  Future<TokenPair?> read() async {
    if (!_loaded) {
      final stored = await _store.read();
      if (!_loaded) {
        _cache = stored;
        _loaded = true;
      }
    }
    return _cache;
  }

  /// Persists the [tokens] of a new session (login, register).
  Future<void> save(TokenPair tokens) {
    _generation++;
    return _write(tokens);
  }

  Future<void> _write(TokenPair tokens) async {
    _cache = tokens;
    _loaded = true;
    await _store.write(tokens);
  }

  /// Forgets the session locally (logout, expiry).
  Future<void> clear() async {
    _generation++;
    _cache = null;
    _loaded = true;
    await _store.clear();
  }

  /// Whether the latest [reportRestricted] was a ban, not a suspension.
  bool restrictedAsBanned = false;

  /// Announces that the account was restricted by the server.
  void reportRestricted({bool banned = false}) {
    restrictedAsBanned = banned;
    _events.add(SessionEvent.restricted);
  }

  /// Reason of the latest `ACCOUNT_RESTRICTED` answer (kept in memory only).
  String? restrictionReason;

  /// Announces a read-only account state reported by a rejected write.
  void reportAccountState({String? restrictionReason}) {
    if (restrictionReason != null) this.restrictionReason = restrictionReason;
    _events.add(SessionEvent.accountStateChanged);
  }

  /// Obtains a usable token pair after the API answered 401 for
  /// [rejectedAccessToken].
  ///
  /// Throws an [UnauthorizedFailure] with `sessionExpired: true` (after
  /// wiping the session and emitting [SessionEvent.expired]) when the refresh
  /// token is rejected, or the transient [AppFailure] when the network failed.
  Future<TokenPair> refreshAfterUnauthorized({String? rejectedAccessToken}) {
    final running = _inFlightRefresh;
    if (running != null && _inFlightGeneration == _generation) return running;

    _inFlightGeneration = _generation;
    final future = _refresh(rejectedAccessToken);
    _inFlightRefresh = future;
    return future.whenComplete(() {
      if (identical(_inFlightRefresh, future)) _inFlightRefresh = null;
    });
  }

  Future<TokenPair> _refresh(String? rejectedAccessToken) async {
    final generation = _generation;
    final current = await read();
    if (current == null) {
      throw const UnauthorizedFailure(sessionExpired: true);
    }
    // Another request already rotated the tokens while this one was in flight.
    if (rejectedAccessToken != null &&
        current.accessToken != rejectedAccessToken) {
      return current;
    }

    try {
      final fresh = await _refresher(current.refreshToken);
      // Signed out or switched accounts meanwhile: nobody owns these tokens,
      // and saving them would bring the old session back.
      if (generation != _generation) throw const UnauthorizedFailure();
      await _write(fresh);
      return fresh;
    } on AppFailure catch (failure) {
      if (failure.isTransient || generation != _generation) rethrow;
      await expireSession();
      throw UnauthorizedFailure(
        sessionExpired: true,
        message: failure.message,
        code: failure.code,
        requestId: failure.requestId,
      );
    }
  }

  /// Wipes the session and tells listeners it expired.
  Future<void> expireSession() async {
    await clear();
    _events.add(SessionEvent.expired);
  }

  /// Releases the event stream (tests / provider disposal).
  Future<void> dispose() => _events.close();
}
