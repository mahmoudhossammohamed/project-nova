import 'package:flutter/foundation.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/api_client.dart';

/// One page of a cursor-paginated endpoint: `{ items, nextCursor }`
/// (`docs/api/API_CONTRACT.md` §1). `nextCursor == null` ⇒ last page.
@immutable
class CursorPage<T> {
  /// Creates a page.
  const CursorPage({required this.items, this.nextCursor});

  /// Decodes the standard envelope, mapping every item with [itemFromJson].
  ///
  /// Throws an [UnknownFailure] if the payload is malformed.
  factory CursorPage.fromJson(
    Object? body,
    T Function(Json json) itemFromJson,
  ) => parseJson(
    body,
    (json) => CursorPage<T>(
      items: (json['items'] as List<Object?>)
          .map((item) => itemFromJson(asJsonObject(item)))
          .toList(growable: false),
      nextCursor: json['nextCursor'] as String?,
    ),
  );

  /// Items of this page.
  final List<T> items;

  /// Opaque cursor for the next page, `null` on the last page.
  final String? nextCursor;
}
