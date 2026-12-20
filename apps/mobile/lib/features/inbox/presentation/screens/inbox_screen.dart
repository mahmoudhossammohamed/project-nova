import 'package:flutter/material.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';

/// Entry point of the **Inbox** tab (chat + notifications).
///
/// Built in a later wave; shows an honest empty state until then.
class InboxScreen extends StatelessWidget {
  /// Creates the screen.
  const InboxScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      appBar: AppBar(title: Text(l10n.bottomBarInbox)),
      body: SafeArea(
        child: EmptyState(
          icon: Icons.forum_outlined,
          title: l10n.inboxEmptyTitle,
          message: l10n.inboxEmptyBody,
        ),
      ),
    );
  }
}
