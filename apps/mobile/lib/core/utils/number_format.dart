import 'package:intl/intl.dart';

/// Compact, locale-aware count: `999`, `1.2K`, `3.4M` (Arabic: `1.2 ألف`).
///
/// Used for views/likes/followers everywhere so numbers stay consistent.
String formatCompactCount(int value, {String? locale}) =>
    NumberFormat.compact(locale: locale).format(value);

/// Full, grouped number in the locale's digits (`12,345`).
String formatCount(int value, {String? locale}) =>
    NumberFormat.decimalPattern(locale).format(value);

/// Video length as `m:ss` or `h:mm:ss` (always Latin digits: it is a clock
/// readout, like a stopwatch).
String formatVideoDuration(Duration duration) {
  final total = duration.isNegative ? Duration.zero : duration;
  final hours = total.inHours;
  final minutes = total.inMinutes.remainder(60);
  final seconds = total.inSeconds.remainder(60);
  final ss = seconds.toString().padLeft(2, '0');
  if (hours > 0) {
    return '$hours:${minutes.toString().padLeft(2, '0')}:$ss';
  }
  return '$minutes:$ss';
}
