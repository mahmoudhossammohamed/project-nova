import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/pagination/paged_notifier.dart';
import 'package:nova_app/core/pagination/paged_state.dart';

class _Item {
  const _Item(this.id);
  final String id;
}

class _Feed extends PagedNotifier<_Item> {
  _Feed(this.script);

  /// cursor ⇒ what that call does.
  final Future<CursorPage<_Item>> Function(String? cursor) script;
  final List<String?> cursors = [];

  @override
  bool get autoLoad => false;

  @override
  Future<CursorPage<_Item>> fetchPage(String? cursor) {
    cursors.add(cursor);
    return script(cursor);
  }

  @override
  String idOf(_Item item) => item.id;
}

void main() {
  CursorPage<_Item> page(List<String> ids, [String? next]) =>
      CursorPage(items: [for (final id in ids) _Item(id)], nextCursor: next);

  late _Feed feed;
  late NotifierProvider<_Feed, PagedState<_Item>> provider;
  late ProviderContainer container;

  void setUpFeed(Future<CursorPage<_Item>> Function(String? cursor) script) {
    feed = _Feed(script);
    provider = NotifierProvider<_Feed, PagedState<_Item>>(() => feed);
    container = ProviderContainer(retry: (_, _) => null);
    addTearDown(container.dispose);
    container.read(provider);
  }

  List<String> ids() =>
      container.read(provider).items.map((i) => i.id).toList();
  PagedState<_Item> state() => container.read(provider);

  test('first page: loading flag, items, cursor', () async {
    final gate = Completer<CursorPage<_Item>>();
    setUpFeed((_) => gate.future);

    final future = container.read(provider.notifier).loadFirstPage();
    expect(state().isLoadingFirst, isTrue);
    expect(state().isEmpty, isFalse);

    gate.complete(page(['a', 'b'], 'c1'));
    await future;

    expect(ids(), ['a', 'b']);
    expect(state().hasLoaded, isTrue);
    expect(state().nextCursor, 'c1');
    expect(state().canLoadMore, isTrue);
    expect(state().isBusy, isFalse);
  });

  test('an empty first page is reported as empty, not as an error', () async {
    setUpFeed((_) async => page([]));
    await container.read(provider.notifier).loadFirstPage();
    expect(state().isEmpty, isTrue);
    expect(state().hasReachedEnd, isTrue);
  });

  test('loadMore appends, de-duplicates and reaches the end', () async {
    setUpFeed((cursor) async {
      return switch (cursor) {
        null => page(['a', 'b'], 'c1'),
        'c1' => page(['b', 'c'], 'c2'), // `b` repeats (new items shifted)
        _ => page(['d']),
      };
    });
    final notifier = container.read(provider.notifier);
    await notifier.loadFirstPage();
    await notifier.loadMore();
    expect(ids(), ['a', 'b', 'c']);
    await notifier.loadMore();
    expect(ids(), ['a', 'b', 'c', 'd']);
    expect(state().hasReachedEnd, isTrue);
    expect(state().canLoadMore, isFalse);

    await notifier.loadMore(); // no-op at the end
    expect(feed.cursors, [null, 'c1', 'c2']);
  });

  test('loadMore is ignored while another request is running', () async {
    final gate = Completer<CursorPage<_Item>>();
    setUpFeed(
      (cursor) =>
          cursor == null ? Future.value(page(['a'], 'c1')) : gate.future,
    );
    final notifier = container.read(provider.notifier);
    await notifier.loadFirstPage();

    final first = notifier.loadMore();
    unawaited(notifier.loadMore());
    unawaited(notifier.loadMore());
    gate.complete(page(['b']));
    await first;

    expect(feed.cursors, [null, 'c1']);
    expect(ids(), ['a', 'b']);
  });

  test(
    'refresh replaces the list and keeps showing old items meanwhile',
    () async {
      var round = 0;
      final gate = Completer<CursorPage<_Item>>();
      setUpFeed((cursor) {
        round++;
        return round == 1 ? Future.value(page(['a', 'b'], 'c1')) : gate.future;
      });
      final notifier = container.read(provider.notifier);
      await notifier.loadFirstPage();

      final refreshing = notifier.refresh();
      expect(state().isRefreshing, isTrue);
      expect(ids(), ['a', 'b']);

      gate.complete(page(['z']));
      await refreshing;
      expect(ids(), ['z']);
      expect(state().hasReachedEnd, isTrue);
    },
  );

  test('first-page failure is blocking and retry recovers', () async {
    var fail = true;
    setUpFeed((_) async {
      if (fail) throw const OfflineFailure();
      return page(['a']);
    });
    final notifier = container.read(provider.notifier);
    await notifier.loadFirstPage();
    expect(state().hasBlockingError, isTrue);
    expect(state().error, isA<OfflineFailure>());
    expect(state().isEmpty, isFalse);

    fail = false;
    await notifier.retry();
    expect(ids(), ['a']);
    expect(state().error, isNull);
  });

  test(
    'loadMore failure is inline, keeps items; retry loads that page',
    () async {
      var fail = true;
      setUpFeed((cursor) async {
        if (cursor == null) return page(['a'], 'c1');
        if (fail) throw const ServerFailure();
        return page(['b']);
      });
      final notifier = container.read(provider.notifier);
      await notifier.loadFirstPage();
      await notifier.loadMore();
      expect(state().hasInlineError, isTrue);
      expect(ids(), ['a']);

      fail = false;
      await notifier.retry();
      expect(ids(), ['a', 'b']);
      expect(feed.cursors, [null, 'c1', 'c1']);
      expect(state().error, isNull);
    },
  );

  test('a failed refresh keeps the old items', () async {
    var round = 0;
    setUpFeed((_) async {
      round++;
      if (round == 2) throw const TimeoutFailure();
      return page(['a'], 'c1');
    });
    final notifier = container.read(provider.notifier);
    await notifier.loadFirstPage();
    await notifier.refresh();
    expect(ids(), ['a']);
    expect(state().error, isA<TimeoutFailure>());
    expect(state().canLoadMore, isTrue);
  });

  test('a response arriving after a refresh started is discarded', () async {
    final slowFirst = Completer<CursorPage<_Item>>();
    var calls = 0;
    setUpFeed((_) {
      calls++;
      return calls == 1 ? slowFirst.future : Future.value(page(['fresh']));
    });
    final notifier = container.read(provider.notifier);
    final stale = notifier.loadFirstPage();
    // The first request is still running when a refresh supersedes it.
    await Future<void>.delayed(Duration.zero);
    final fresh = notifier.refresh();
    await fresh;
    slowFirst.complete(page(['stale']));
    await stale;

    expect(ids(), ['fresh']);
  });

  test('local helpers: updateItem, removeWhere, prepend', () async {
    setUpFeed((_) async => page(['a', 'b']));
    final notifier = container.read(provider.notifier);
    await notifier.loadFirstPage();

    notifier
      ..prepend(const _Item('z'))
      ..prepend(const _Item('a')) // duplicate ignored
      ..removeWhere((i) => i.id == 'b')
      ..updateItem('a', (_) => const _Item('a'));
    expect(ids(), ['z', 'a']);
  });

  test('disposing while loading does not throw', () async {
    final gate = Completer<CursorPage<_Item>>();
    setUpFeed((_) => gate.future);
    final future = container.read(provider.notifier).loadFirstPage();
    container.dispose();
    gate.complete(page(['a']));
    await future;
  });
}
