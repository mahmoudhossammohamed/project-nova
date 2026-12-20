import 'package:intl/intl.dart';
import 'package:nova_app/core/l10n/l10n.dart';

/// "Just now", "5 minutes ago", "2 days ago" … then a plain date after four
/// weeks. [now] is injectable for tests.
String formatRelativeTime(
  AppLocalizations l10n,
  DateTime time, {
  DateTime? now,
}) {
  final reference = now ?? DateTime.now();
  final diff = reference.difference(time);
  if (diff.inSeconds < 60) return l10n.timeJustNow;
  if (diff.inMinutes < 60) return l10n.timeMinutesAgo(diff.inMinutes);
  if (diff.inHours < 24) return l10n.timeHoursAgo(diff.inHours);
  if (diff.inDays < 7) return l10n.timeDaysAgo(diff.inDays);
  if (diff.inDays < 28) return l10n.timeWeeksAgo(diff.inDays ~/ 7);
  return DateFormat.yMMMd(l10n.localeName).format(time.toLocal());
}

/// Localised calendar date (`Jan 5, 2026` / `٥ يناير ٢٠٢٦`).
String formatDate(AppLocalizations l10n, DateTime time) =>
    DateFormat.yMMMMd(l10n.localeName).format(time.toLocal());
