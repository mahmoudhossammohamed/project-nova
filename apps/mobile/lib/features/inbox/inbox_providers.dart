import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Number of unread conversations + notifications, shown as a badge on the
/// Inbox tab. There is no inbox backend client yet, so this honestly reports
/// `0`; the inbox feature replaces this provider with the real count.
final unreadInboxCountProvider = Provider<int>((ref) => 0);
