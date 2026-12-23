import 'dart:io';

import 'package:path_provider/path_provider.dart';

/// Small named JSON documents kept between launches. Never tokens: those stay
/// in `TokenStore`. Every operation is best effort: a missing or broken store
/// only means the app waits for the server.
///
/// Production: [FileSnapshotStore]. Tests: [InMemorySnapshotStore].
abstract interface class SnapshotStore {
  /// The document called [name], or `null` when there is none.
  Future<String?> read(String name);

  /// Replaces the document called [name].
  Future<void> write(String name, String contents);

  /// Removes the document called [name].
  Future<void> delete(String name);

  /// Removes every document.
  Future<void> clear();
}

/// [SnapshotStore] in the app's cache directory: private to the app and left
/// out of device backups.
class FileSnapshotStore implements SnapshotStore {
  /// Creates the store; inject [directory] in tests.
  FileSnapshotStore({Future<Directory> Function()? directory})
    : _directory = directory ?? _defaultDirectory;

  final Future<Directory> Function() _directory;

  static Future<Directory> _defaultDirectory() async {
    final base = await getApplicationCacheDirectory();
    return Directory('${base.path}${Platform.pathSeparator}nova_snapshots');
  }

  Future<File> _file(String name) async {
    final directory = await _directory();
    return File('${directory.path}${Platform.pathSeparator}$name.json');
  }

  @override
  Future<String?> read(String name) async {
    try {
      final file = await _file(name);
      return await file.exists() ? await file.readAsString() : null;
    } on Object {
      return null;
    }
  }

  @override
  Future<void> write(String name, String contents) async {
    try {
      final file = await _file(name);
      await file.parent.create(recursive: true);
      // Written aside and renamed, so a crash never leaves half a document.
      final temp = await File('${file.path}.tmp').writeAsString(contents);
      await temp.rename(file.path);
    } on Object {
      // Full or read-only disk: the next launch waits for the server.
    }
  }

  @override
  Future<void> delete(String name) async {
    try {
      await (await _file(name)).delete();
    } on Object {
      // Not there.
    }
  }

  @override
  Future<void> clear() async {
    try {
      await (await _directory()).delete(recursive: true);
    } on Object {
      // Nothing was saved, or the OS removed it first.
    }
  }
}

/// Volatile [SnapshotStore] for tests.
class InMemorySnapshotStore implements SnapshotStore {
  /// Documents by name.
  final Map<String, String> documents = {};

  @override
  Future<String?> read(String name) async => documents[name];

  @override
  Future<void> write(String name, String contents) async =>
      documents[name] = contents;

  @override
  Future<void> delete(String name) async => documents.remove(name);

  @override
  Future<void> clear() async => documents.clear();
}
