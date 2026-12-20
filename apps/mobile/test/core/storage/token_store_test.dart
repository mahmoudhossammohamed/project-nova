import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:nova_app/core/storage/token_store.dart';

class _MockSecureStorage extends Mock implements FlutterSecureStorage {}

void main() {
  const pair = TokenPair(accessToken: 'a-secret', refreshToken: 'r-secret');

  group('TokenPair', () {
    test('round-trips through its persisted JSON', () {
      final withExpiry = TokenPair(
        accessToken: 'a',
        refreshToken: 'r',
        accessTokenExpiresAt: DateTime.utc(2030, 1, 2, 3),
      );
      expect(TokenPair.tryDecode(withExpiry.encode()), withExpiry);
    });

    test('fromApiJson computes the expiry from expiresIn', () {
      final now = DateTime.utc(2025);
      final tokens = TokenPair.fromApiJson({
        'accessToken': 'a',
        'refreshToken': 'r',
        'expiresIn': 900,
      }, now: now);
      expect(tokens.accessTokenExpiresAt, now.add(const Duration(minutes: 15)));
    });

    test('fromApiJson rejects responses without tokens', () {
      expect(
        () => TokenPair.fromApiJson({'accessToken': 'a'}),
        throwsFormatException,
      );
    });

    test('tryDecode returns null for malformed blobs', () {
      expect(TokenPair.tryDecode(null), isNull);
      expect(TokenPair.tryDecode(''), isNull);
      expect(TokenPair.tryDecode('not json'), isNull);
      expect(TokenPair.tryDecode('[1,2]'), isNull);
      expect(TokenPair.tryDecode('{"accessToken":"a"}'), isNull);
    });

    test('toString never reveals the secrets', () {
      expect(pair.toString(), isNot(contains('secret')));
    });
  });

  group('InMemoryTokenStore', () {
    test('stores, reads and clears', () async {
      final store = InMemoryTokenStore();
      expect(await store.read(), isNull);
      await store.write(pair);
      expect(await store.read(), pair);
      await store.clear();
      expect(await store.read(), isNull);
    });
  });

  group('SecureTokenStore', () {
    late _MockSecureStorage storage;
    late SecureTokenStore store;

    setUp(() {
      storage = _MockSecureStorage();
      store = SecureTokenStore(storage: storage);
    });

    test('writes one JSON blob under a single key', () async {
      when(
        () => storage.write(
          key: any(named: 'key'),
          value: any(named: 'value'),
        ),
      ).thenAnswer((_) async {});
      await store.write(pair);
      final captured = verify(
        () => storage.write(
          key: captureAny(named: 'key'),
          value: captureAny(named: 'value'),
        ),
      ).captured;
      expect(captured.first, 'nova.session.tokens');
      expect(TokenPair.tryDecode(captured.last as String), pair);
    });

    test('reads what was stored', () async {
      when(
        () => storage.read(key: any(named: 'key')),
      ).thenAnswer((_) async => pair.encode());
      expect(await store.read(), pair);
    });

    test('a corrupted entry is treated as signed out and wiped', () async {
      when(
        () => storage.read(key: any(named: 'key')),
      ).thenThrow(Exception('keystore error'));
      when(() => storage.deleteAll()).thenAnswer((_) async {});
      expect(await store.read(), isNull);
      verify(() => storage.deleteAll()).called(1);
    });

    test('clear wipes the storage and survives keystore failures', () async {
      when(() => storage.deleteAll()).thenThrow(Exception('unavailable'));
      await store.clear();
      verify(() => storage.deleteAll()).called(1);
    });
  });
}
