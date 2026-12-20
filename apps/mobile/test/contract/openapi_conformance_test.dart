import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/features/chat/domain/entities/chat_message.dart';
import 'package:nova_app/features/comments/data/comments_repository.dart';
import 'package:nova_app/features/search/domain/search_models.dart';
import 'package:nova_app/shared/models/report_reason.dart';
import 'package:nova_app/shared/share/share_service.dart';
import 'package:nova_app/shared/video/video_repository.dart';

import '../support/openapi_contract.dart';

/// Static half of the contract conformance suite (the runtime half is the
/// request validator inside `FakeHttpAdapter`, which checks every request any
/// test makes: path, method, query, body fields, types and enums).
///
/// Here the app's *source* is scanned so endpoints that no widget test happens
/// to exercise are covered too, and the wire enums are compared with
/// `packages/shared-contracts/openapi.json`.
void main() {
  final contract = OpenApiContract.instance;
  final spec =
      jsonDecode(
            File(
              '../../packages/shared-contracts/openapi.json',
            ).readAsStringSync(),
          )
          as Map<String, Object?>;

  /// `lib/` files that hold API path literals.
  final sources = [
    for (final f in Directory('lib').listSync(recursive: true))
      if (f is File &&
          f.path.endsWith('.dart') &&
          !f.path.contains('/generated/') &&
          !f.path.endsWith('.g.dart') &&
          !f.path.endsWith('.freezed.dart') &&
          !f.path.endsWith('routes.dart'))
        f,
  ];

  // `_api.get('/x'`, `api.post(\n '/x'`, `PagedEndpoint('/x'`.
  final call = RegExp(
    r"(?:\.(get|post|put|patch|delete)(?:<[^>]*>)?|PagedEndpoint)\(\s*'(/[^']*)'",
  );
  // A path held in a variable first (`final path = '/comments/…/like'`).
  final literal = RegExp(r"(?:path|url)\s*=\s*'(/[a-z][^']*)'");

  /// Paths with an enum segment, expanded to every value the app can send.
  List<String> expand(String path) => switch (path) {
    '/feed/x' => [for (final k in FeedKind.values) '/feed/${k.path}'],
    '/share/x/x' => [for (final k in ShareKind.values) '/share/${k.path}/x'],
    _ => [path],
  };

  String normalise(String path) => path
      .replaceAll(RegExp(r'\$\{[^}]*\}'), 'x')
      .replaceAll(RegExp(r'\$[A-Za-z_]\w*'), 'x')
      .split('?')
      .first;

  test('the validator rejects what it should', () {
    expect(contract.validate(method: 'GET', path: '/videos/1'), isEmpty);
    expect(contract.validate(method: 'PATCH', path: '/nope'), isNotEmpty);
    expect(contract.validate(method: 'PUT', path: '/me/settings'), isNotEmpty);
    expect(
      contract.validate(
        method: 'POST',
        path: '/videos/1/share',
        body: {'channel': 'system'},
      ),
      isNotEmpty,
    );
    expect(
      contract.validate(
        method: 'POST',
        path: '/videos/1/share',
        body: {'channel': 'EXTERNAL', 'extra': 1},
      ),
      isNotEmpty,
    );
    expect(
      contract.validate(
        method: 'POST',
        path: '/videos/1/share',
        body: {'channel': 'EXTERNAL'},
      ),
      isEmpty,
    );
  });

  test('the scanner finds the app call sites', () {
    var count = 0;
    for (final file in sources) {
      count += call.allMatches(file.readAsStringSync()).length;
    }
    // Guards the scanner itself: a regex that stops matching must fail.
    expect(count, greaterThan(100));
  });

  test('every endpoint path and method used by the app is in openapi.json', () {
    final problems = <String>[];
    for (final file in sources) {
      final text = file.readAsStringSync();
      for (final m in call.allMatches(text)) {
        final method = (m.group(1) ?? 'get').toUpperCase();
        final path = normalise(m.group(2)!);
        for (final p in expand(path)) {
          problems.addAll(
            contract
                .validate(method: method, path: p)
                .where((e) => !e.contains('required JSON body')),
          );
        }
      }
      for (final m in literal.allMatches(text)) {
        final path = normalise(m.group(1)!);
        // Method unknown: the path must exist with at least one method.
        final attempts = [
          for (final method in ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
            contract.validate(method: method, path: path),
        ];
        if (attempts.every((p) => p.isNotEmpty)) {
          problems.add(attempts.first.first);
        }
      }
    }
    expect(problems.toSet(), isEmpty);
  });

  test('query keys written next to a call are declared by the contract', () {
    final query = RegExp(
      r'''\.(get|delete)\(\s*'(/[^']*)',\s*query:\s*\{([^}]*)\}''',
    );
    final key = RegExp(r'''['"](\w+)['"]\s*:''');
    final problems = <String>[];
    for (final file in sources) {
      for (final m in query.allMatches(file.readAsStringSync())) {
        final keys = {
          for (final k in key.allMatches(m.group(3)!)) k.group(1)!: 'x',
        };
        for (final p in expand(normalise(m.group(2)!))) {
          problems.addAll(
            contract.validate(
              method: m.group(1)!.toUpperCase(),
              path: p,
              query: keys,
              checkQueryValues: false,
            ),
          );
        }
      }
    }
    expect(problems.toSet(), isEmpty);
  });

  Set<String> enumOf(String schema, String property) {
    final schemas =
        (spec['components']! as Map<String, Object?>)['schemas']!
            as Map<String, Object?>;
    final props =
        (schemas[schema]! as Map<String, Object?>)['properties']!
            as Map<String, Object?>;
    return {
      for (final v
          in (props[property]! as Map<String, Object?>)['enum']!
              as List<Object?>)
        v! as String,
    };
  }

  Set<String> queryEnum(String path, String name, [String method = 'get']) {
    final op =
        ((spec['paths']! as Map<String, Object?>)['/api/v1$path']!
                as Map<String, Object?>)[method]!
            as Map<String, Object?>;
    final param = (op['parameters']! as List<Object?>)
        .cast<Map<String, Object?>>()
        .firstWhere((p) => p['name'] == name);
    return {
      for (final v
          in (param['schema']! as Map<String, Object?>)['enum']!
              as List<Object?>)
        v! as String,
    };
  }

  group('wire enums match openapi.json', () {
    test('report reasons', () {
      expect(
        ReportReason.values.map((r) => r.apiValue).toSet(),
        enumOf('ReportInputDto', 'reason'),
      );
    });

    test('share channels', () {
      expect(
        ShareChannel.values.map((c) => c.apiValue).toSet(),
        enumOf('ShareVideoDto', 'channel'),
      );
    });

    test('message delete scope and comment sort', () {
      expect(
        MessageDeleteScope.values.map((s) => s.wireName).toSet(),
        queryEnum('/messages/{id}', 'scope', 'delete'),
      );
      expect(
        CommentSort.values.map((s) => s.apiValue).toSet(),
        queryEnum('/videos/{videoId}/comments', 'sort'),
      );
    });

    test('search type and sort', () {
      expect(
        SearchType.values.map((t) => t.name).toSet(),
        queryEnum('/search', 'type'),
      );
      expect(
        SearchSort.values.map((t) => t.name).toSet(),
        queryEnum('/search', 'sort'),
      );
    });

    test('every @JsonValue in the app is a contract enum value', () {
      final all = <String>{};
      void collect(Object? node) {
        if (node is Map) {
          final values = node['enum'];
          if (values is List) all.addAll(values.whereType<String>());
          node.values.forEach(collect);
        } else if (node is List) {
          node.forEach(collect);
        }
      }

      collect(spec);
      final jsonValue = RegExp(r'''@JsonValue\('([^']*)'\)''');
      final unknown = <String>[];
      for (final f in Directory('lib').listSync(recursive: true)) {
        if (f is! File ||
            !f.path.endsWith('.dart') ||
            f.path.endsWith('.g.dart')) {
          continue;
        }
        for (final m in jsonValue.allMatches(f.readAsStringSync())) {
          if (!all.contains(m.group(1))) {
            unknown.add('${f.path}: ${m.group(1)}');
          }
        }
      }
      expect(unknown, isEmpty);
    });
  });
}
