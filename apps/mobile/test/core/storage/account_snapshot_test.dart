import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/storage/account_snapshot.dart';
import 'package:nova_app/core/storage/snapshot_store.dart';

void main() {
  late InMemorySnapshotStore store;
  var now = DateTime.utc(2026);

  setUp(() {
    store = InMemorySnapshotStore();
    now = DateTime.utc(2026);
  });

  AccountSnapshot snapshot() => AccountSnapshot(store, now: () => now);

  test(
    'only the open account reads and writes; late writes are lost',
    () async {
      final first = snapshot();
      await first.open('a');
      await first.write('a', AccountSnapshot.feed, {'n': 1});
      await first.write('b', AccountSnapshot.profile, {'n': 2});
      expect(store.documents.keys, [AccountSnapshot.feed]);

      await first.clear();
      await first.write('a', AccountSnapshot.feed, {'n': 3}); // signed out
      expect(store.documents, isEmpty);
    },
  );

  test('opening another account deletes the previous one', () async {
    final first = snapshot();
    await first.open('a');
    await first.write('a', AccountSnapshot.profile, {'n': 1});

    final next = snapshot();
    await next.open('b');
    expect(next.read(AccountSnapshot.profile), isNull);
    expect(store.documents, isEmpty);
  });

  test('a document older than maxAge is deleted', () async {
    final first = snapshot();
    await first.open('a');
    await first.write('a', AccountSnapshot.feed, {'n': 1});
    const day = Duration(hours: 24);

    now = now.add(const Duration(hours: 23, minutes: 59));
    expect(first.read(AccountSnapshot.feed, maxAge: day), {'n': 1});
    now = now.add(const Duration(minutes: 1));
    expect(first.read(AccountSnapshot.feed, maxAge: day), isNull);
    await first.open('a');
    expect(store.documents, isEmpty);
  });

  test('the file store survives a restart and clear removes it all', () async {
    final root = await Directory.systemTemp.createTemp('nova_snapshot_test');
    addTearDown(() => root.delete(recursive: true));
    final directory = Directory('${root.path}${Platform.pathSeparator}saved');
    AccountSnapshot launch() =>
        AccountSnapshot(FileSnapshotStore(directory: () async => directory));

    final first = launch();
    await first.open('a');
    await first.write('a', AccountSnapshot.profile, {'n': 1});
    await first.write('a', AccountSnapshot.profile, {'n': 2});

    final second = launch();
    await second.open('a');
    expect(second.read(AccountSnapshot.profile), {'n': 2});
    await second.clear();
    expect(directory.existsSync(), isFalse);
  });
}
