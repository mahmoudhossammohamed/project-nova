import 'dart:async';
import 'dart:collection';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import 'openapi_contract.dart';

/// What a [FakeHttpAdapter] route answers.
class FakeResponse {
  /// JSON response with [status].
  FakeResponse.json(this.status, [this.body, this.headers = const {}])
    : error = null;

  /// Simulates a transport failure (offline, timeout …).
  FakeResponse.fail(this.error) : status = 0, body = null, headers = const {};

  /// Simulates "no network".
  factory FakeResponse.offline() => FakeResponse.fail(
    DioException.connectionError(
      requestOptions: RequestOptions(),
      reason: 'offline',
    ),
  );

  /// The API error envelope (contract §1).
  factory FakeResponse.apiError(
    int status,
    String code, {
    String message = 'error',
    List<Map<String, String>>? details,
    Map<String, List<String>> headers = const {},
  }) => FakeResponse.json(status, {
    'statusCode': status,
    'code': code,
    'message': message,
    'requestId': 'req-test',
    'timestamp': '2025-01-01T00:00:00.000Z',
    'path': '/test',
    'details': ?details,
  }, headers);

  /// HTTP status (0 for transport failures).
  final int status;

  /// Decoded JSON body.
  final Object? body;

  /// Extra response headers.
  final Map<String, List<String>> headers;

  /// Transport error to raise instead of answering.
  final DioException? error;
}

/// A route handler.
typedef FakeHandler = FutureOr<FakeResponse> Function(RequestOptions options);

/// In-memory Dio transport: no sockets, deterministic, records every request.
///
/// ```dart
/// final http = FakeHttpAdapter()
///   ..onJson('GET', '/api/v1/me', 200, meJson())
///   ..on('POST', '/api/v1/auth/login', (o) => FakeResponse.apiError(401, 'INVALID_CREDENTIALS'));
/// ```
///
/// Routes can also hold a *sequence* of handlers ([onSequence]) – each call
/// uses the next one (the last repeats).
class FakeHttpAdapter implements HttpClientAdapter {
  final Map<String, Queue<FakeHandler>> _routes = {};

  /// Every request that reached the transport, in order.
  final List<RequestOptions> requests = [];

  /// Requests matching [method] and a path suffix.
  List<RequestOptions> requestsTo(String method, String path) => requests
      .where((r) => r.method == method && r.path.endsWith(path))
      .toList();

  /// Registers [handler] for `METHOD path` (path relative to the API root
  /// e.g. `/me`; the adapter matches on the suffix).
  void on(String method, String path, FakeHandler handler) =>
      onSequence(method, path, [handler]);

  /// Registers a constant JSON response.
  void onJson(String method, String path, int status, [Object? body]) =>
      on(method, path, (_) => FakeResponse.json(status, body));

  /// Registers handlers consumed one per request (the last one repeats).
  void onSequence(String method, String path, List<FakeHandler> handlers) {
    _routes['$method $path'] = Queue.of(handlers);
  }

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    _checkContract(options);
    final key = _routes.keys.where(
      (k) => k == '${options.method} ${_relative(options.path)}',
    );
    if (key.isEmpty) {
      return _toBody(
        FakeResponse.apiError(404, 'NOT_FOUND', message: 'no fake route'),
      );
    }
    final queue = _routes[key.first]!;
    final handler = queue.length > 1 ? queue.removeFirst() : queue.first;
    final response = await handler(options);
    final error = response.error;
    if (error != null) {
      throw DioException(
        requestOptions: options,
        type: error.type,
        error: error.error,
        message: error.message,
      );
    }
    return _toBody(response);
  }

  /// Every request any test makes must conform to `openapi.json`; violations
  /// fail the running test on teardown (so app code cannot swallow them).
  void _checkContract(RequestOptions options) {
    if (!contractCheck) return;
    final base = Uri.tryParse(options.baseUrl);
    final uri = options.uri;
    if (uri.hasAuthority && base != null && uri.host != base.host) return;
    final data = options.data;
    final problems = OpenApiContract.instance.validate(
      method: options.method,
      path: uri.path,
      query: {...uri.queryParameters},
      body: data is Map ? data.cast<String, Object?>() : data,
    );
    if (problems.isEmpty) return;
    final first = _violations.isEmpty;
    _violations.addAll(problems);
    if (first) {
      addTearDown(() {
        if (_violations.isNotEmpty) {
          fail('Request violates openapi.json:\n  ${_violations.join('\n  ')}');
        }
      });
    }
  }

  final List<String> _violations = [];

  /// Set to `false` for tests that deliberately send non-contract requests.
  bool contractCheck = true;

  String _relative(String path) {
    final uri = Uri.parse(path);
    final value = uri.path;
    return value.startsWith('/api/v1') ? value.substring(7) : value;
  }

  ResponseBody _toBody(FakeResponse response) {
    final bytes = response.body == null
        ? Uint8List(0)
        : Uint8List.fromList(utf8.encode(jsonEncode(response.body)));
    return ResponseBody.fromBytes(
      bytes,
      response.status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
        ...response.headers,
      },
    );
  }

  @override
  void close({bool force = false}) {}
}
