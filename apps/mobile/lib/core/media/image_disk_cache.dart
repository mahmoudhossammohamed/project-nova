import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';
import 'package:path_provider/path_provider.dart';

/// One downloaded image and what the server said about keeping it.
class FetchedImage {
  /// Creates the result of a download.
  const FetchedImage(this.bytes, {this.maxAge, this.noStore = false});

  /// Encoded image bytes.
  final Uint8List bytes;

  /// `Cache-Control: max-age`, when the server sent one.
  final Duration? maxAge;

  /// `Cache-Control: no-store`: never written to disk.
  final bool noStore;
}

/// Downloads [url]; throws [NetworkImageLoadException] unless it gets a 200.
typedef ImageFetcher = Future<FetchedImage> Function(Uri url);

final HttpClient _httpClient = HttpClient();

/// The default [ImageFetcher]: a plain `GET`, like `Image.network`.
Future<FetchedImage> fetchImageOverHttp(Uri url) async {
  final request = await _httpClient.getUrl(url);
  final response = await request.close();
  if (response.statusCode != HttpStatus.ok) {
    await response.drain<List<int>>(<int>[]);
    throw NetworkImageLoadException(statusCode: response.statusCode, uri: url);
  }
  final bytes = await consolidateHttpClientResponseBytes(response);
  final cacheControl =
      (response.headers[HttpHeaders.cacheControlHeader] ?? const <String>[])
          .join(',')
          .toLowerCase();
  final maxAge = int.tryParse(
    RegExp(r'max-age=(\d+)').firstMatch(cacheControl)?.group(1) ?? '',
  );
  return FetchedImage(
    bytes,
    maxAge: maxAge == null ? null : Duration(seconds: maxAge),
    noStore: cacheControl.contains('no-store'),
  );
}

/// Signed URLs give temporary access to private media: they are never written
/// to disk.
bool isSignedMediaUrl(Uri uri) {
  final query = uri.queryParameters;
  return query.containsKey('sig') ||
      query.containsKey('Signature') ||
      query.containsKey('X-Amz-Signature');
}

/// [url] when it may be saved on the device, `null` when it is signed or
/// unreadable.
String? savableMediaUrl(String? url) {
  final uri = url == null ? null : Uri.tryParse(url);
  return uri == null || isSignedMediaUrl(uri) ? null : url;
}

/// Drops every cached picture, in memory and on disk (on sign-out).
Future<void> clearImageCaches() {
  PaintingBinding.instance.imageCache
    ..clear()
    ..clearLiveImages();
  return ImageDiskCache.instance.clear();
}

/// Size-limited, least-recently-used disk cache of network images.
///
/// * An entry is fresh for the server's `max-age` (a week when it sends
///   none). A stale entry is downloaded again, and still served when the
///   network or the server is down.
/// * `no-store` responses and signed URLs (private media) are never written.
/// * Disk errors fall back to the network: caching must never break images.
class ImageDiskCache {
  /// Creates a cache; the arguments let tests control the disk, the network
  /// and the clock.
  ImageDiskCache({
    Future<Directory> Function()? directory,
    ImageFetcher? fetch,
    this.maxBytes = 100 * 1024 * 1024,
    DateTime Function()? now,
  }) : _directory = directory ?? _defaultDirectory,
       _fetch = fetch ?? fetchImageOverHttp,
       _now = now ?? DateTime.now;

  /// The cache behind `NovaNetworkImage`.
  static ImageDiskCache instance = ImageDiskCache();

  static const _defaultMaxAge = Duration(days: 7);

  /// Upper bound of the files on disk.
  final int maxBytes;

  final Future<Directory> Function() _directory;
  final ImageFetcher _fetch;
  final DateTime Function() _now;

  final Map<String, Future<Uint8List>> _pending = {};
  Future<_Store?>? _opening;

  /// Bumped by [clear] so downloads still running are not written back.
  int _generation = 0;

  static Future<Directory> _defaultDirectory() async {
    final base = await getApplicationCacheDirectory();
    return Directory('${base.path}${Platform.pathSeparator}nova_images');
  }

  /// The bytes of [url], from disk when possible. Concurrent calls for the
  /// same URL share one download.
  Future<Uint8List> load(String url) {
    return _pending[url] ??= _load(url).whenComplete(() {
      _pending.remove(url);
    });
  }

  /// Forgets the copy of [url], so that the next load downloads it again.
  Future<void> evict(String url) async {
    final store = await _open();
    if (store != null) await _remove(store, _keyOf(url));
  }

  /// Deletes every cached file.
  Future<void> clear() async {
    _generation++;
    _opening = null;
    try {
      final directory = await _directory();
      if (await directory.exists()) await directory.delete(recursive: true);
    } on Object {
      // No cache directory, or the OS removed it first.
    }
  }

  Future<Uint8List> _load(String url) async {
    final generation = _generation;
    final uri = Uri.parse(url);
    final store = isSignedMediaUrl(uri) ? null : await _open();
    final key = _keyOf(url);
    final cached = store?.entries[key];
    if (store != null && cached != null && _now().isBefore(cached.expires)) {
      final bytes = await _read(store, key, cached);
      if (bytes != null) return bytes;
    }
    try {
      final image = await _fetch(uri);
      // Not a picture: as with a failed download, the old copy is better.
      if (image.bytes.isEmpty) throw StateError('Empty image: $url');
      if (store != null && !image.noStore && generation == _generation) {
        await _write(store, key, image, generation);
      }
      return image.bytes;
    } on Object catch (error) {
      if (store != null && cached != null) {
        // Gone or forbidden: drop the copy. Offline or a server error: the
        // old copy beats a broken image.
        if (error is NetworkImageLoadException &&
            const {401, 403, 404, 410}.contains(error.statusCode)) {
          await _remove(store, key);
        } else {
          final bytes = await _read(store, key, cached);
          if (bytes != null) return bytes;
        }
      }
      rethrow;
    }
  }

  /// 64-bit FNV-1a: a stable, filesystem-safe file name for a URL.
  static String _keyOf(String url) {
    var hash = 0xcbf29ce484222325;
    for (final unit in url.codeUnits) {
      hash = (hash ^ unit) * 0x100000001b3;
    }
    return hash.toRadixString(16);
  }

  Future<_Store?> _open() {
    return _opening ??= _scan().then((store) {
      if (store == null) _opening = null;
      return store;
    });
  }

  /// Indexes the files left by earlier runs, named `<key>.<expiry seconds>`.
  Future<_Store?> _scan() async {
    try {
      final directory = await _directory();
      await directory.create(recursive: true);
      final store = _Store(directory);
      await for (final file in directory.list()) {
        if (file is! File) continue;
        final parts = file.uri.pathSegments.last.split('.');
        final expiry = parts.length == 2 ? int.tryParse(parts[1]) : null;
        if (expiry == null) {
          await file.delete(); // a write that never finished
          continue;
        }
        final stat = await file.stat();
        store.add(
          parts[0],
          _Entry(
            file,
            size: stat.size,
            expires: DateTime.fromMillisecondsSinceEpoch(expiry * 1000),
            lastUsed: stat.modified,
          ),
        );
      }
      return store;
    } on Object {
      return null; // no usable cache directory
    }
  }

  Future<Uint8List?> _read(_Store store, String key, _Entry entry) async {
    try {
      final bytes = await entry.file.readAsBytes();
      entry.lastUsed = _now();
      await entry.file.setLastModified(entry.lastUsed);
      return bytes;
    } on FileSystemException {
      store.remove(key); // the OS may purge the cache directory
      return null;
    }
  }

  Future<void> _write(
    _Store store,
    String key,
    FetchedImage image,
    int generation,
  ) async {
    final size = image.bytes.length;
    // One huge file must not push everything else out.
    if (size > maxBytes ~/ 2) return;
    final expires = _now().add(image.maxAge ?? _defaultMaxAge);
    final path = '${store.directory.path}${Platform.pathSeparator}$key';
    try {
      final temp = await File('$path.tmp').writeAsBytes(image.bytes);
      await _remove(store, key);
      final file = await temp.rename(
        '$path.${expires.millisecondsSinceEpoch ~/ 1000}',
      );
      if (generation != _generation) {
        await file.delete();
        return;
      }
      await file.setLastModified(_now());
      store.add(
        key,
        _Entry(file, size: size, expires: expires, lastUsed: _now()),
      );
      await _evict(store);
    } on FileSystemException {
      // Full or read-only disk: the image is still shown, just not kept.
    }
  }

  Future<void> _evict(_Store store) async {
    if (store.bytes <= maxBytes) return;
    final oldestFirst = store.entries.entries.toList()
      ..sort((a, b) => a.value.lastUsed.compareTo(b.value.lastUsed));
    for (final MapEntry(:key) in oldestFirst) {
      // Free a little extra so that not every write has to evict.
      if (store.bytes <= maxBytes * 9 ~/ 10) break;
      await _remove(store, key);
    }
  }

  Future<void> _remove(_Store store, String key) async {
    final entry = store.remove(key);
    if (entry == null) return;
    try {
      await entry.file.delete();
    } on FileSystemException {
      // Already gone.
    }
  }
}

class _Store {
  _Store(this.directory);

  final Directory directory;
  final Map<String, _Entry> entries = {};

  /// Total size of [entries].
  int bytes = 0;

  void add(String key, _Entry entry) {
    remove(key);
    entries[key] = entry;
    bytes += entry.size;
  }

  _Entry? remove(String key) {
    final entry = entries.remove(key);
    if (entry != null) bytes -= entry.size;
    return entry;
  }
}

class _Entry {
  _Entry(
    this.file, {
    required this.size,
    required this.expires,
    required this.lastUsed,
  });

  final File file;
  final int size;
  final DateTime expires;
  DateTime lastUsed;
}
