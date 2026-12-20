/// Kind of a [CaptionSegment].
enum CaptionSegmentType {
  /// Plain text.
  text,

  /// `#hashtag`.
  hashtag,

  /// `@mention`.
  mention,
}

/// One run of a parsed caption.
class CaptionSegment {
  /// Creates a segment; [text] includes the leading `#`/`@` for tags.
  const CaptionSegment(this.type, this.text);

  /// What it is.
  final CaptionSegmentType type;

  /// Raw text of the run.
  final String text;

  /// Hashtag/username without the leading symbol (`#flutter` → `flutter`);
  /// the same as [text] for plain runs.
  String get value =>
      type == CaptionSegmentType.text ? text : text.substring(1);

  @override
  bool operator ==(Object other) =>
      other is CaptionSegment && other.type == type && other.text == text;

  @override
  int get hashCode => Object.hash(type, text);

  @override
  String toString() => 'CaptionSegment($type, "$text")';
}

// Tags start at a word boundary (so `me@example.com` is not a mention) and
// may contain any Unicode letter/digit, which covers Arabic hashtags.
final RegExp _tagPattern = RegExp(
  r'(?<![\p{L}\p{N}_])([#@])([\p{L}\p{N}_][\p{L}\p{N}_.]*[\p{L}\p{N}_]|[\p{L}\p{N}_])',
  unicode: true,
);

/// Splits a caption into plain text, `#hashtag` and `@mention` runs, keeping
/// the original characters so joining all [CaptionSegment.text] values
/// reproduces the input exactly.
///
/// Hashtags may not contain dots (a trailing dot is punctuation); mentions
/// may (usernames allow `.` inside, never at the end).
List<CaptionSegment> parseCaption(String caption) {
  final segments = <CaptionSegment>[];
  var cursor = 0;
  for (final match in _tagPattern.allMatches(caption)) {
    final symbol = match.group(1)!;
    var body = match.group(2)!;
    if (symbol == '#') {
      final dot = body.indexOf('.');
      if (dot >= 0) body = body.substring(0, dot);
    }
    final end = match.start + 1 + body.length;
    if (match.start > cursor) {
      segments.add(
        CaptionSegment(
          CaptionSegmentType.text,
          caption.substring(cursor, match.start),
        ),
      );
    }
    segments.add(
      CaptionSegment(
        symbol == '#' ? CaptionSegmentType.hashtag : CaptionSegmentType.mention,
        '$symbol$body',
      ),
    );
    cursor = end;
  }
  if (cursor < caption.length) {
    segments.add(
      CaptionSegment(CaptionSegmentType.text, caption.substring(cursor)),
    );
  }
  return segments;
}
