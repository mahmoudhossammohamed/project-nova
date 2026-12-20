import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/realtime/realtime_socket.dart';
import 'package:nova_app/core/storage/token_store.dart';

/// Connection phase of the realtime client.
enum RealtimeStatus {
  /// Not wanted (signed out / app in background) or gave up (session invalid).
  disconnected,

  /// First connection attempt in progress.
  connecting,

  /// Handshake complete.
  connected,

  /// Lost the connection; waiting for / performing a retry.
  reconnecting,
}

/// Snapshot published on [RealtimeClient.states].
@immutable
class RealtimeConnectionState {
  /// Creates a state.
  const RealtimeConnectionState(this.status, {this.attempt = 0});

  /// Phase.
  final RealtimeStatus status;

  /// Consecutive failed attempts since the last successful connection.
  final int attempt;

  /// Handshake complete.
  bool get isConnected => status == RealtimeStatus.connected;

  /// A connection is wanted but not established yet.
  bool get isConnecting =>
      status == RealtimeStatus.connecting ||
      status == RealtimeStatus.reconnecting;

  @override
  bool operator ==(Object other) =>
      other is RealtimeConnectionState &&
      other.status == status &&
      other.attempt == attempt;

  @override
  int get hashCode => Object.hash(status, attempt);

  @override
  String toString() => 'RealtimeConnectionState($status, attempt: $attempt)';
}

/// An event could not be sent because there is no connection.
class RealtimeNotConnectedException implements Exception {
  /// Creates the exception.
  const RealtimeNotConnectedException();

  @override
  String toString() => 'RealtimeNotConnectedException';
}

/// The server answered an event with `{ ok: false, code, message }` (or did
/// not answer in time: [code] `ACK_TIMEOUT`).
class RealtimeAckException implements Exception {
  /// Creates the exception.
  const RealtimeAckException({required this.code, this.message});

  /// Machine-readable code (`MESSAGING_NOT_ALLOWED`, `FORBIDDEN`, …).
  final String code;

  /// Human-readable reason, when provided.
  final String? message;

  /// Converts to the app's failure taxonomy.
  AppFailure toFailure() => switch (code) {
    'ACK_TIMEOUT' => const TimeoutFailure(),
    'NOT_FOUND' => NotFoundFailure(message: message, code: code),
    'VALIDATION_ERROR' => ValidationFailure(message: message, code: code),
    'RATE_LIMITED' => RateLimitedFailure(message: message, code: code),
    _ when _isAuthCode(code) => UnauthorizedFailure(
      message: message,
      code: code,
    ),
    _
        when code.contains('FORBIDDEN') ||
            code.contains('NOT_ALLOWED') ||
            code.contains('BLOCKED') ||
            code.startsWith('ACCOUNT_') =>
      ForbiddenFailure(message: message, code: code),
    _ => UnknownFailure(message: message, code: code),
  };

  static bool _isAuthCode(String code) =>
      code == 'UNAUTHORIZED' ||
      code == 'TOKEN_EXPIRED' ||
      code == 'TOKEN_INVALID';

  @override
  String toString() => 'RealtimeAckException($code, $message)';
}

/// Exponential reconnect back-off: `base · 2^(attempt-1)` capped at [maxDelay],
/// optionally spread by ±[jitter] (a fraction, `0.2` = ±20 %).
@immutable
class BackoffPolicy {
  /// Creates a policy.
  const BackoffPolicy({
    this.base = const Duration(seconds: 1),
    this.maxDelay = const Duration(seconds: 30),
    this.jitter = 0,
  });

  /// Delay before the first retry.
  final Duration base;

  /// Upper bound.
  final Duration maxDelay;

  /// Random spread fraction in `0..1`.
  final double jitter;

  /// Delay before retry number [attempt] (1-based).
  Duration delayFor(int attempt, {Random? random}) {
    final exponent = min(max(attempt - 1, 0), 20);
    final raw = base.inMilliseconds * (1 << exponent);
    final capped = min(raw, maxDelay.inMilliseconds);
    if (jitter <= 0 || random == null) return Duration(milliseconds: capped);
    final spread = (random.nextDouble() * 2 - 1) * jitter;
    return Duration(milliseconds: (capped * (1 + spread)).round());
  }
}

/// The app's realtime connection (Socket.IO namespace `/realtime`).
///
/// Features talk to this interface only, so everything built on it can be
/// tested with a fake socket (see `SocketRealtimeClient`).
abstract interface class RealtimeClient {
  /// Current connection state.
  RealtimeConnectionState get state;

  /// Connection state changes.
  Stream<RealtimeConnectionState> get states;

  /// Decoded server events (broadcast).
  Stream<RealtimeEvent> get events;

  /// Starts (and keeps alive) the connection. Idempotent.
  Future<void> start();

  /// Closes the connection and stops reconnecting. Idempotent.
  Future<void> stop();

  /// `message:send`; resolves with the stored message JSON (`ack.message`),
  /// or `null` when the ack carried none. Throws
  /// [RealtimeNotConnectedException] / [RealtimeAckException].
  Future<Json?> sendMessage(SendMessagePayload payload);

  /// `conversation:read`.
  Future<void> markRead(String conversationId, {String? upToMessageId});

  /// `typing:start` / `typing:stop` (fire-and-forget, dropped when offline).
  void setTyping(String conversationId, {required bool typing});

  /// `presence:watch`; the set is re-sent after every reconnect.
  void watchPresence(Iterable<String> userIds);

  /// Releases resources.
  Future<void> dispose();
}

/// Reads the current access token (`null` when signed out).
typedef AccessTokenReader = Future<TokenPair?> Function();

/// Obtains a fresh token pair after [rejected] was refused; throws an
/// [AppFailure] (`UnauthorizedFailure.sessionExpired` when the session is
/// gone, a transient failure when the network is down).
typedef AccessTokenRefresher = Future<TokenPair> Function(String? rejected);

/// [RealtimeClient] over a [RealtimeSocket].
///
/// * One fresh socket per attempt, authenticated with the current access
///   token. A token that expires within [refreshMargin] is refreshed first.
/// * `connect_error: unauthorized` (or an `UNAUTHORIZED` ack) ⇒ refresh the
///   token through [refreshToken] and reconnect at once; after
///   [maxAuthRetries] consecutive rejections the client gives up (the REST
///   layer will have ended the session by then).
/// * Every other failure ⇒ exponential back-off ([BackoffPolicy]).
/// * Incoming `message:new` is acknowledged automatically (⇒ DELIVERED).
class SocketRealtimeClient implements RealtimeClient {
  /// Creates the client.
  SocketRealtimeClient({
    required this.url,
    required RealtimeSocketFactory socketFactory,
    required AccessTokenReader readToken,
    required AccessTokenRefresher refreshToken,
    this.backoff = const BackoffPolicy(jitter: 0.2),
    this.ackTimeout = const Duration(seconds: 10),
    this.refreshMargin = const Duration(seconds: 30),
    this.maxAuthRetries = 2,
    DateTime Function()? now,
    Random? random,
  }) : _socketFactory = socketFactory,
       _readToken = readToken,
       _refreshToken = refreshToken,
       _now = now ?? DateTime.now,
       _random = random ?? Random();

  /// Server root (the `/realtime` namespace is appended).
  final String url;

  /// Reconnect delays.
  final BackoffPolicy backoff;

  /// How long to wait for an event acknowledgement.
  final Duration ackTimeout;

  /// Refresh the token before connecting when it expires within this span.
  final Duration refreshMargin;

  /// Consecutive `unauthorized` answers tolerated before giving up.
  final int maxAuthRetries;

  final RealtimeSocketFactory _socketFactory;
  final AccessTokenReader _readToken;
  final AccessTokenRefresher _refreshToken;
  final DateTime Function() _now;
  final Random _random;

  final StreamController<RealtimeConnectionState> _states =
      StreamController<RealtimeConnectionState>.broadcast();
  final StreamController<RealtimeEvent> _events =
      StreamController<RealtimeEvent>.broadcast();

  RealtimeConnectionState _state = const RealtimeConnectionState(
    RealtimeStatus.disconnected,
  );
  RealtimeSocket? _socket;
  Timer? _retryTimer;
  bool _wanted = false;
  int _attempt = 0;
  int _authRetries = 0;
  int _generation = 0;
  String? _currentToken;
  Set<String> _watched = const {};

  @override
  RealtimeConnectionState get state => _state;

  @override
  Stream<RealtimeConnectionState> get states => _states.stream;

  @override
  Stream<RealtimeEvent> get events => _events.stream;

  void _setState(RealtimeStatus status) {
    final next = RealtimeConnectionState(status, attempt: _attempt);
    if (next == _state) return;
    _state = next;
    if (!_states.isClosed) _states.add(next);
  }

  @override
  Future<void> start() async {
    if (_wanted) return;
    _wanted = true;
    _attempt = 0;
    _authRetries = 0;
    await _connect();
  }

  @override
  Future<void> stop() async {
    _wanted = false;
    _generation++;
    _retryTimer?.cancel();
    _retryTimer = null;
    _closeSocket();
    _attempt = 0;
    _setState(RealtimeStatus.disconnected);
  }

  void _closeSocket() {
    final socket = _socket;
    _socket = null;
    socket?.dispose();
  }

  Future<void> _connect() async {
    if (!_wanted) return;
    final generation = ++_generation;
    _setState(
      _attempt == 0 ? RealtimeStatus.connecting : RealtimeStatus.reconnecting,
    );
    TokenPair? tokens;
    try {
      tokens = await _readToken();
      if (tokens != null && _expiresSoon(tokens)) {
        tokens = await _refreshToken(tokens.accessToken);
      }
    } on AppFailure catch (failure) {
      if (generation != _generation) return;
      if (failure.isTransient) {
        _scheduleRetry();
      } else {
        await _giveUp();
      }
      return;
    }
    if (generation != _generation || !_wanted) return;
    if (tokens == null) {
      await _giveUp();
      return;
    }

    _currentToken = tokens.accessToken;
    _closeSocket();
    final socket = _socketFactory(url: url, token: tokens.accessToken);
    _socket = socket;
    socket.onConnect = () {
      _handleConnected(generation);
    };
    socket.onDisconnect = (reason) {
      _handleDisconnected(generation);
    };
    socket.onConnectError = (message) {
      _handleConnectError(generation, message);
    };
    socket.onEvent = (name, data, ack) {
      _handleEvent(generation, name, data, ack);
    };
    socket.connect();
  }

  bool _expiresSoon(TokenPair tokens) {
    final expiresAt = tokens.accessTokenExpiresAt;
    return expiresAt != null && expiresAt.difference(_now()) < refreshMargin;
  }

  void _handleConnected(int generation) {
    if (generation != _generation) return;
    _attempt = 0;
    _authRetries = 0;
    _setState(RealtimeStatus.connected);
    if (_watched.isNotEmpty) _emitWatch();
  }

  void _handleDisconnected(int generation) {
    if (generation != _generation || !_wanted) return;
    _scheduleRetry();
  }

  void _handleConnectError(int generation, String message) {
    if (generation != _generation || !_wanted) return;
    if (message.toLowerCase().contains('unauthorized')) {
      unawaited(_handleUnauthorized(generation));
    } else {
      _scheduleRetry();
    }
  }

  Future<void> _handleUnauthorized(int generation) async {
    _authRetries++;
    if (_authRetries > maxAuthRetries) {
      await _giveUp();
      return;
    }
    _closeSocket();
    try {
      await _refreshToken(_currentToken);
    } on AppFailure catch (failure) {
      if (generation != _generation) return;
      if (failure.isTransient) {
        _scheduleRetry();
      } else {
        await _giveUp();
      }
      return;
    }
    if (generation != _generation || !_wanted) return;
    await _connect();
  }

  Future<void> _giveUp() async {
    _wanted = false;
    _generation++;
    _retryTimer?.cancel();
    _closeSocket();
    _setState(RealtimeStatus.disconnected);
  }

  void _scheduleRetry() {
    if (!_wanted) return;
    _closeSocket();
    _attempt++;
    _setState(RealtimeStatus.reconnecting);
    _retryTimer?.cancel();
    _retryTimer = Timer(
      backoff.delayFor(_attempt, random: _random),
      () => unawaited(_connect()),
    );
  }

  void _handleEvent(
    int generation,
    String name,
    Object? data,
    void Function(Object?)? ack,
  ) {
    if (generation != _generation) return;
    final event = decodeRealtimeEvent(name, data);
    if (event == null) {
      ack?.call(<String, Object?>{'ok': false});
      return;
    }
    ack?.call(<String, Object?>{'ok': true});
    if (!_events.isClosed) _events.add(event);
  }

  Future<Json?> _emitWithAck(String event, Object? payload) {
    final socket = _socket;
    if (socket == null || !socket.connected || !_state.isConnected) {
      return Future.error(const RealtimeNotConnectedException());
    }
    final completer = Completer<Json?>();
    final timer = Timer(ackTimeout, () {
      if (!completer.isCompleted) {
        completer.completeError(
          const RealtimeAckException(code: 'ACK_TIMEOUT'),
        );
      }
    });
    socket.emit(
      event,
      payload,
      ack: (result) {
        timer.cancel();
        if (completer.isCompleted) return;
        final json = result is Map ? Map<String, dynamic>.from(result) : null;
        if (json != null && json['ok'] == false) {
          final code = (json['code'] as String?) ?? 'UNKNOWN';
          final error = RealtimeAckException(
            code: code,
            message: json['message'] as String?,
          );
          if (error.toFailure() is UnauthorizedFailure && _wanted) {
            unawaited(_handleUnauthorized(_generation));
          }
          completer.completeError(error);
        } else {
          completer.complete(json);
        }
      },
    );
    return completer.future;
  }

  @override
  Future<Json?> sendMessage(SendMessagePayload payload) async {
    final ack = await _emitWithAck(
      RealtimeEventNames.messageSend,
      payload.toJson(),
    );
    final message = ack?['message'] ?? ack?['data'];
    return message is Map ? Map<String, dynamic>.from(message) : null;
  }

  @override
  Future<void> markRead(String conversationId, {String? upToMessageId}) async {
    await _emitWithAck(RealtimeEventNames.conversationRead, {
      'conversationId': conversationId,
      'upToMessageId': ?upToMessageId,
    });
  }

  @override
  void setTyping(String conversationId, {required bool typing}) {
    final socket = _socket;
    if (socket == null || !socket.connected) return;
    socket.emit(
      typing ? RealtimeEventNames.typingStart : RealtimeEventNames.typingStop,
      {'conversationId': conversationId},
    );
  }

  @override
  void watchPresence(Iterable<String> userIds) {
    final next = userIds.take(100).toSet();
    if (setEquals(next, _watched)) return;
    _watched = next;
    if (_state.isConnected) _emitWatch();
  }

  void _emitWatch() {
    _socket?.emit(RealtimeEventNames.presenceWatch, {
      'userIds': _watched.toList(growable: false),
    }, ack: (_) {});
  }

  @override
  Future<void> dispose() async {
    await stop();
    await _states.close();
    await _events.close();
  }
}
