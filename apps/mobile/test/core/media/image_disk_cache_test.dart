import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/media/image_disk_cache.dart';

class _Server {
  final List<String> requests = [];
  Object? error;
  Completer<void>? gate;
  Duration? maxAge;
  bool noStore = false;
  bool empty = false;

  Future<FetchedImage> fetch(Uri url) async {
    requests.add('$url');
    await gate?.future;
    final failure = error;
    if (failure != null) throw failure;
    return FetchedImage(
      Uint8List(empty ? 0 : 100),
      maxAge: maxAge,
      noStore: noStore,
    );
  }
}

void main() {
  const a = 'https://cdn.test/a.jpg';
  const b = 'https://cdn.test/b.jpg';
  const c = 'https://cdn.test/c.jpg';

  late Directory root;
  late _Server server;
  var now = DateTime(2026);

  setUp(() {
    root = Directory.systemTemp.createTempSync('nova_images');
    server = _Server();
    now = DateTime(2026);
  });
  tearDown(() {
    if (root.existsSync()) root.deleteSync(recursive: true);
  });

  ImageDiskCache open({int maxBytes = 1000}) => ImageDiskCache(
    directory: () async => root,
    fetch: server.fetch,
    maxBytes: maxBytes,
    now: () => now,
  );

  void wait(Duration time) => now = now.add(time);

  int files() =>
      root.existsSync() ? root.listSync().whereType<File>().length : 0;

  test('a stored image survives a restart without a new download', () async {
    await open().load(a);
    expect(await open().load(a), hasLength(100));
    expect(server.requests, [a]);
  });

  test('evicts the least recently used image over the size limit', () async {
    final cache = open(maxBytes: 250);
    await cache.load(a);
    wait(const Duration(minutes: 1));
    await cache.load(b);
    wait(const Duration(minutes: 1));
    await cache.load(a); // a is now more recent than b
    wait(const Duration(minutes: 1));
    await cache.load(c);
    expect(files(), 2);

    server.requests.clear();
    await cache.load(a);
    await cache.load(c);
    expect(server.requests, isEmpty);
    await cache.load(b);
    expect(server.requests, [b]);
  });

  test('never writes no-store responses or signed URLs', () async {
    final cache = open();
    server.noStore = true;
    await cache.load(a);
    server.noStore = false;
    await cache.load('https://api.test/media/x.jpg?exp=1&sig=ab');
    await cache.load('https://s3.test/x.jpg?X-Amz-Signature=ab');
    expect(files(), 0);
    expect(server.requests, hasLength(3));
  });

  test('downloads again after max-age, keeping the old copy offline', () async {
    final cache = open();
    server.maxAge = const Duration(hours: 1);
    await cache.load(a);
    wait(const Duration(hours: 2));
    await cache.load(a);
    expect(server.requests, hasLength(2));

    wait(const Duration(hours: 2));
    server.error = const SocketException('offline');
    expect(await cache.load(a), hasLength(100));
  });

  test('drops the copy of an image the server no longer serves', () async {
    final cache = open();
    server.maxAge = Duration.zero;
    await cache.load(a);
    server.error = NetworkImageLoadException(
      statusCode: 404,
      uri: Uri.parse(a),
    );
    await expectLater(cache.load(a), throwsA(isA<NetworkImageLoadException>()));
    expect(files(), 0);
  });

  test('an empty download is not kept; the old copy is used', () async {
    final cache = open();
    server.maxAge = Duration.zero;
    await cache.load(a);
    server.empty = true;
    expect(await cache.load(a), hasLength(100));
    expect(files(), 1);
    await expectLater(cache.load(b), throwsStateError);
    expect(files(), 1);
  });

  test('shares one download between concurrent loads', () async {
    final cache = open();
    server.gate = Completer<void>();
    final both = Future.wait([cache.load(a), cache.load(a)]);
    server.gate!.complete();
    await both;
    expect(server.requests, [a]);
  });

  test('clear removes everything, including downloads still running', () async {
    final cache = open();
    await cache.load(a);
    server.gate = Completer<void>();
    final running = cache.load(b);
    await cache.clear();
    server.gate!.complete();
    await running;
    expect(files(), 0);
  });

  test('the default fetcher reads Cache-Control and rejects errors', () async {
    final web = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => web.close(force: true));
    web.listen((request) {
      final response = request.response;
      if (request.uri.path == '/missing') {
        response.statusCode = HttpStatus.notFound;
      } else {
        response.headers.set('cache-control', 'private, max-age=120');
        response.add([1, 2, 3]);
      }
      response.close();
    });
    final base = 'http://127.0.0.1:${web.port}';

    final image = await fetchImageOverHttp(Uri.parse('$base/a'));
    expect(image.bytes, [1, 2, 3]);
    expect(image.maxAge, const Duration(seconds: 120));
    expect(image.noStore, isFalse);
    await expectLater(
      fetchImageOverHttp(Uri.parse('$base/missing')),
      throwsA(isA<NetworkImageLoadException>()),
    );
  });
}
