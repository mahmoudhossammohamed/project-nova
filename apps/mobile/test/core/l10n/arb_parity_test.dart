import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// Guards the l10n contract: every key exists in both languages, every
/// declared placeholder is used by the translation, and nothing is empty.
void main() {
  Map<String, dynamic> load(String lang) =>
      jsonDecode(File('lib/core/l10n/arb/app_$lang.arb').readAsStringSync())
          as Map<String, dynamic>;

  final en = load('en');
  final ar = load('ar');

  Set<String> messageKeys(Map<String, dynamic> arb) =>
      arb.keys.where((k) => !k.startsWith('@')).toSet();

  Set<String> declaredPlaceholders(String key) {
    final meta = en['@$key'] as Map<String, dynamic>?;
    final placeholders = meta?['placeholders'] as Map<String, dynamic>?;
    return placeholders?.keys.toSet() ?? const {};
  }

  test('both ARBs declare the same message keys', () {
    expect(
      messageKeys(ar).difference(messageKeys(en)),
      isEmpty,
      reason: 'keys only in app_ar.arb',
    );
    expect(
      messageKeys(en).difference(messageKeys(ar)),
      isEmpty,
      reason: 'keys missing from app_ar.arb',
    );
  });

  test('translations are not empty and use every declared placeholder', () {
    for (final key in messageKeys(en)) {
      final english = en[key] as String;
      final arabic = ar[key] as String;
      expect(arabic.trim(), isNotEmpty, reason: key);
      for (final name in declaredPlaceholders(key)) {
        expect(english, contains('{$name'), reason: '$key (en) lacks $name');
        expect(arabic, contains('{$name'), reason: '$key (ar) lacks $name');
      }
    }
  });

  test('messages that use placeholders carry metadata in the template', () {
    final usesPlaceholder = RegExp(r'\{\s*[A-Za-z_]\w*\s*[,}]');
    for (final key in messageKeys(en)) {
      if (usesPlaceholder.hasMatch(en[key] as String)) {
        expect(declaredPlaceholders(key), isNotEmpty, reason: '@$key missing');
      }
    }
  });

  test('messages avoid the ASCII apostrophe (an ICU quoting character)', () {
    for (final key in messageKeys(en)) {
      expect(en[key] as String, isNot(contains("'")), reason: key);
      expect(ar[key] as String, isNot(contains("'")), reason: key);
    }
  });

  test('every ARB key is used by the app', () {
    final source = Directory('lib')
        .listSync(recursive: true)
        .whereType<File>()
        .where(
          (f) =>
              f.path.endsWith('.dart') &&
              !f.path.contains('/l10n/generated/') &&
              !f.path.endsWith('.g.dart') &&
              !f.path.endsWith('.freezed.dart'),
        )
        .map((f) => f.readAsStringSync())
        .join('\n');
    final unused = [
      for (final key in messageKeys(en))
        if (!RegExp('\\.$key\\b').hasMatch(source)) key,
    ];
    expect(unused, isEmpty, reason: 'remove unused strings from both ARBs');
  });
}
