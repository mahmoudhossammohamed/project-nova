import 'dart:async';
import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/storage/snapshot_store.dart';

typedef _Saved = ({DateTime savedAt, Map<String, Object?> data});

/// What is saved on this device so the app can open before the server
/// answers: the signed-in account's profile and first feed page.
///
/// It only ever holds **one account's** data: [open] deletes anybody else's,
/// [write] is ignored unless that account is open, and [clear] (sign-out,
/// deletion, suspension) removes everything. Never put tokens or signed media
/// links in it.
class AccountSnapshot {
  /// Creates the snapshot over [_store]; inject [now] in tests.
  AccountSnapshot(this._store, {DateTime Function()? now})
    : _now = now ?? DateTime.now;

  /// Document with the signed-in user's profile.
  static const profile = 'profile';

  /// Document with the first page of the For You feed.
  static const feed = 'feed';

  static const _documents = [profile, feed];

  final SnapshotStore _store;
  final DateTime Function() _now;
  final Map<String, _Saved> _memory = {};
  String? _owner;

  /// Disk work runs in call order, so a late write never survives [clear].
  Future<void> _disk = Future.value();

  /// Account whose data may be read and written (`null` after [clear]).
  String? get owner => _owner;

  /// Loads what was saved for [accountId], deleting anybody else's. Saved
  /// documents can be [read] once this completes.
  Future<void> open(String accountId) {
    if (_owner == accountId) return _disk;
    _owner = accountId;
    _memory.clear();
    return _queue(() => _load(accountId));
  }

  Future<void> _load(String accountId) async {
    final found = <String, _Saved>{};
    for (final name in _documents) {
      final raw = await _store.read(name);
      if (raw == null) continue;
      try {
        final json = jsonDecode(raw) as Map<String, Object?>;
        if (json['account'] != accountId) return await _store.clear();
        found[name] = (
          savedAt: DateTime.parse(json['savedAt']! as String),
          data: json['data']! as Map<String, Object?>,
        );
      } on Object {
        await _store.delete(name); // damaged or from another app version
      }
    }
    if (_owner != accountId) return;
    for (final MapEntry(:key, :value) in found.entries) {
      _memory.putIfAbsent(key, () => value);
    }
  }

  /// The saved document called [name], unless it is older than [maxAge].
  Map<String, Object?>? read(String name, {Duration? maxAge}) {
    final saved = _memory[name];
    if (saved == null) return null;
    if (maxAge != null) {
      final age = _now().difference(saved.savedAt);
      // Far in the future means the clock moved: don't trust it either.
      if (age >= maxAge || age < const Duration(minutes: -5)) {
        unawaited(remove(name));
        return null;
      }
    }
    return saved.data;
  }

  /// Saves [data] for [accountId]; ignored unless that account is open.
  Future<void> write(String accountId, String name, Map<String, Object?> data) {
    if (_owner != accountId) return Future.value();
    final savedAt = _now().toUtc();
    final document = jsonEncode({
      'account': accountId,
      'savedAt': savedAt.toIso8601String(),
      'data': data,
    });
    _memory[name] = (
      savedAt: savedAt,
      data: (jsonDecode(document) as Map)['data'] as Map<String, Object?>,
    );
    return _queue(() => _store.write(name, document));
  }

  /// Forgets one document.
  Future<void> remove(String name) {
    if (_owner == null) return Future.value();
    _memory.remove(name);
    return _queue(() => _store.delete(name));
  }

  /// Forgets everything; nothing can be written until the next [open].
  Future<void> clear() {
    _owner = null;
    _memory.clear();
    return _queue(_store.clear);
  }

  Future<void> _queue(Future<void> Function() work) =>
      _disk = _disk.then((_) => work()).catchError((Object _) {});
}

/// Where the snapshot documents live (the cache directory by default).
final snapshotStoreProvider = Provider<SnapshotStore>(
  (ref) => FileSnapshotStore(),
);

/// The signed-in account's saved data.
final accountSnapshotProvider = Provider<AccountSnapshot>(
  (ref) => AccountSnapshot(ref.watch(snapshotStoreProvider)),
);
