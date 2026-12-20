import 'dart:convert';
import 'dart:io';

/// The authoritative API contract (`packages/shared-contracts/openapi.json`)
/// as a request validator.
///
/// Used by the fake HTTP adapter so every request any test makes is checked
/// for: known method + path, declared query parameters, body field names,
/// required fields, primitive types and enum values.
class OpenApiContract {
  OpenApiContract._(this._doc) {
    final paths = _doc['paths']! as Map<String, Object?>;
    for (final entry in paths.entries) {
      if (!entry.key.startsWith('/api/v1')) continue;
      final template = entry.key.substring('/api/v1'.length);
      final regex = RegExp(
        '^${template.split('/').map((s) => s.startsWith('{') ? '[^/]+' : RegExp.escape(s)).join('/')}\$',
      );
      _operations.add(
        _Route(template, regex, entry.value! as Map<String, Object?>),
      );
    }
    // Literal routes win over parameterised ones (`/conversations/unread-count`).
    _operations.sort(
      (a, b) => '{'
          .allMatches(a.template)
          .length
          .compareTo('{'.allMatches(b.template).length),
    );
  }

  /// Loads the contract relative to `apps/mobile` (the `flutter test` cwd).
  static final OpenApiContract instance = OpenApiContract._(
    jsonDecode(
          File(
            '../../packages/shared-contracts/openapi.json',
          ).readAsStringSync(),
        )
        as Map<String, Object?>,
  );

  final Map<String, Object?> _doc;
  final List<_Route> _operations = [];

  /// All `(METHOD, template)` pairs of the API, e.g. `GET /videos/{id}`.
  Iterable<String> get operations => [
    for (final route in _operations)
      for (final method in route.item.keys)
        if (_methods.contains(method))
          '${method.toUpperCase()} ${route.template}',
  ];

  static const _methods = {'get', 'post', 'put', 'patch', 'delete'};

  Map<String, Object?>? _schemas() =>
      (_doc['components']! as Map<String, Object?>)['schemas']
          as Map<String, Object?>?;

  Map<String, Object?> _resolve(Object? schema) {
    var current = (schema ?? <String, Object?>{}) as Map<String, Object?>;
    while (current[r'$ref'] != null) {
      final name = (current[r'$ref']! as String).split('/').last;
      current = _schemas()![name]! as Map<String, Object?>;
    }
    return current;
  }

  /// Returns the problems found with a request (empty = conforms).
  ///
  /// [path] is the request path *without* query, with or without `/api/v1`.
  List<String> validate({
    required String method,
    required String path,
    Map<String, Object?> query = const {},
    Object? body,
    bool checkQueryValues = true,
  }) {
    final relative = path.startsWith('/api/v1') ? path.substring(7) : path;
    final candidates = _operations.where((r) => r.regex.hasMatch(relative));
    if (candidates.isEmpty) return ['$method $relative: path not in contract'];
    final route = candidates.firstWhere(
      (r) => r.item.containsKey(method.toLowerCase()),
      orElse: () => candidates.first,
    );
    final op = route.item[method.toLowerCase()] as Map<String, Object?>?;
    if (op == null) {
      return [
        '$method ${route.template}: method not in contract '
            '(has ${route.item.keys.where(_methods.contains).join(', ').toUpperCase()})',
      ];
    }
    final problems = <String>[];
    final where = '$method ${route.template}';

    final declared = <String, Map<String, Object?>>{
      for (final p in [
        ...(route.item['parameters'] as List<Object?>? ?? const []),
        ...(op['parameters'] as List<Object?>? ?? const []),
      ])
        if ((p! as Map<String, Object?>)['in'] == 'query')
          (p as Map<String, Object?>)['name']! as String: p,
    };
    for (final entry in query.entries) {
      final param = declared[entry.key];
      if (param == null) {
        problems.add('$where: undeclared query parameter "${entry.key}"');
        continue;
      }
      if (!checkQueryValues) continue;
      problems.addAll(
        _checkValue(
          _resolve(param['schema']),
          entry.value,
          '$where ?${entry.key}',
          fromString: true,
        ),
      );
    }

    final requestBody = op['requestBody'] as Map<String, Object?>?;
    final content = requestBody?['content'] as Map<String, Object?>?;
    final json = content?['application/json'] as Map<String, Object?>?;
    if (json != null && body is Map) {
      problems.addAll(
        _checkValue(_resolve(json['schema']), body, '$where body'),
      );
    } else if (json != null &&
        body == null &&
        requestBody?['required'] == true) {
      problems.add('$where: required JSON body missing');
    } else if (content == null && body is Map && body.isNotEmpty) {
      problems.add('$where: sends a body but the contract declares none');
    }
    return problems;
  }

  List<String> _checkValue(
    Map<String, Object?> schema,
    Object? value,
    String where, {
    bool fromString = false,
  }) {
    if (value == null) {
      return schema['nullable'] == true
          ? const []
          : ['$where: null not allowed'];
    }
    final allOf = schema['allOf'] as List<Object?>?;
    if (allOf != null) {
      return [for (final s in allOf) ..._checkValue(_resolve(s), value, where)];
    }
    final oneOf = (schema['oneOf'] ?? schema['anyOf']) as List<Object?>?;
    if (oneOf != null) {
      final attempts = [
        for (final s in oneOf) _checkValue(_resolve(s), value, where),
      ];
      return attempts.any((a) => a.isEmpty) ? const [] : attempts.first;
    }
    final enumValues = schema['enum'] as List<Object?>?;
    if (enumValues != null &&
        !enumValues.contains(fromString ? _coerce(value, enumValues) : value)) {
      return ['$where: "$value" is not one of $enumValues'];
    }
    final type = schema['type'];
    switch (type) {
      case 'string':
        if (value is! String) return ['$where: expected string, got $value'];
        final max = schema['maxLength'];
        if (max is int && value.length > max) {
          return ['$where: longer than $max'];
        }
      case 'integer':
        final ok =
            value is int || (fromString && int.tryParse('$value') != null);
        if (!ok) return ['$where: expected integer, got $value'];
      case 'number':
        final ok =
            value is num || (fromString && num.tryParse('$value') != null);
        if (!ok) return ['$where: expected number, got $value'];
      case 'boolean':
        final ok =
            value is bool ||
            (fromString && ('$value' == 'true' || '$value' == 'false'));
        if (!ok) return ['$where: expected boolean, got $value'];
      case 'array':
        if (value is! List) return ['$where: expected array, got $value'];
        final items = schema['items'];
        return [
          if (items != null)
            for (var i = 0; i < value.length; i++)
              ..._checkValue(_resolve(items), value[i], '$where[$i]'),
        ];
      case 'object':
      case null:
        if (value is! Map) {
          return type == null
              ? const []
              : ['$where: expected object, got $value'];
        }
        final props = (schema['properties'] as Map<String, Object?>?) ?? {};
        final problems = <String>[];
        final required = (schema['required'] as List<Object?>?) ?? const [];
        for (final key in required) {
          if (!value.containsKey(key)) {
            problems.add('$where: missing required "$key"');
          }
        }
        for (final entry in value.entries) {
          final prop = props[entry.key];
          if (prop == null) {
            if (props.isNotEmpty || schema['additionalProperties'] != true) {
              if (schema['additionalProperties'] is Map) continue;
              problems.add('$where: unknown field "${entry.key}"');
            }
            continue;
          }
          problems.addAll(
            _checkValue(_resolve(prop), entry.value, '$where.${entry.key}'),
          );
        }
        return problems;
    }
    return const [];
  }

  Object? _coerce(Object? value, List<Object?> allowed) {
    for (final a in allowed) {
      if ('$a' == '$value') return a;
    }
    return value;
  }
}

class _Route {
  _Route(this.template, this.regex, this.item);
  final String template;
  final RegExp regex;
  final Map<String, Object?> item;
}
