import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/video/caption_parser.dart';
import 'package:nova_app/core/design_system/video/full_screen_video_frame.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/utils/number_format.dart';
import 'package:nova_app/core/utils/relative_time.dart';

void main() {
  setUpAll(initializeDateFormatting);

  group('number formatting', () {
    test('compact counts', () {
      expect(formatCompactCount(0), '0');
      expect(formatCompactCount(999), '999');
      expect(formatCompactCount(1200), '1.2K');
      expect(formatCompactCount(15300), '15.3K');
      expect(formatCompactCount(2500000), '2.5M');
    });

    test('video durations', () {
      expect(formatVideoDuration(const Duration(seconds: 5)), '0:05');
      expect(formatVideoDuration(const Duration(seconds: 65)), '1:05');
      expect(
        formatVideoDuration(const Duration(minutes: 61, seconds: 1)),
        '1:01:01',
      );
      expect(formatVideoDuration(const Duration(seconds: -3)), '0:00');
    });
  });

  group('relative time', () {
    final now = DateTime.utc(2025, 6, 15, 12);

    for (final locale in const ['en', 'ar']) {
      test('buckets are pluralised in $locale', () async {
        final l10n = await AppLocalizations.delegate.load(Locale(locale));
        String at(Duration ago) =>
            formatRelativeTime(l10n, now.subtract(ago), now: now);

        expect(at(const Duration(seconds: 10)), l10n.timeJustNow);
        expect(at(const Duration(minutes: 5)), l10n.timeMinutesAgo(5));
        expect(at(const Duration(hours: 3)), l10n.timeHoursAgo(3));
        expect(at(const Duration(days: 2)), l10n.timeDaysAgo(2));
        expect(at(const Duration(days: 14)), l10n.timeWeeksAgo(2));
        // Older than four weeks falls back to a localised date.
        expect(at(const Duration(days: 90)), isNot(contains('ago')));
      });
    }

    test('English reads naturally, singular and plural', () async {
      final l10n = await AppLocalizations.delegate.load(const Locale('en'));
      expect(l10n.timeMinutesAgo(1), '1 minute ago');
      expect(l10n.timeMinutesAgo(5), '5 minutes ago');
    });
  });

  group('parseCaption', () {
    test('splits text, hashtags and mentions', () {
      expect(parseCaption('Hello #nova world @ada!'), const [
        CaptionSegment(CaptionSegmentType.text, 'Hello '),
        CaptionSegment(CaptionSegmentType.hashtag, '#nova'),
        CaptionSegment(CaptionSegmentType.text, ' world '),
        CaptionSegment(CaptionSegmentType.mention, '@ada'),
        CaptionSegment(CaptionSegmentType.text, '!'),
      ]);
    });

    test('supports Arabic hashtags and exposes the bare value', () {
      final tag = parseCaption('مرحبا #عربي').last;
      expect(tag.type, CaptionSegmentType.hashtag);
      expect(tag.value, 'عربي');
    });

    test('an e-mail address is not a mention', () {
      expect(parseCaption('write me@example.com'), const [
        CaptionSegment(CaptionSegmentType.text, 'write me@example.com'),
      ]);
    });

    test('mentions keep dots, hashtags stop at them', () {
      expect(parseCaption('@a.b #tag.end').map((s) => s.text), [
        '@a.b',
        ' ',
        '#tag',
        '.end',
      ]);
    });

    test('empty caption yields no segments', () {
      expect(parseCaption(''), isEmpty);
    });
  });

  group('VideoFrameFit.resolve', () {
    const phone = 9 / 19.5;

    test('portrait videos close to the screen fill it (cover)', () {
      expect(
        VideoFrameFit.resolve(videoAspect: 9 / 16, viewportAspect: phone),
        BoxFit.cover,
      );
    });

    test('landscape videos are letterboxed, never cropped', () {
      expect(
        VideoFrameFit.resolve(videoAspect: 16 / 9, viewportAspect: phone),
        BoxFit.contain,
      );
    });

    test('very different portrait ratios would crop too much (contain)', () {
      expect(
        VideoFrameFit.resolve(videoAspect: 3 / 4, viewportAspect: 9 / 21),
        BoxFit.contain,
      );
    });

    test('invalid aspect ratios fall back to contain', () {
      expect(
        VideoFrameFit.resolve(videoAspect: 0, viewportAspect: phone),
        BoxFit.contain,
      );
    });
  });
}
