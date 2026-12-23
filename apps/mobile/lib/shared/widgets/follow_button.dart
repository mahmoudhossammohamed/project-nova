import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/social/follow_overrides.dart';
import 'package:nova_app/shared/social/social_repository.dart';

/// Follow / Following / Requested toggle for [user] with optimistic update
/// (see `FollowOverrides`). Renders nothing for the signed-in user.
class FollowButton extends ConsumerWidget {
  /// Creates the button.
  const FollowButton({
    required this.user,
    super.key,
    this.size = NovaButtonSize.small,
    this.expand = false,
    this.onChanged,
  });

  /// Target account (its `viewer` flags seed the initial status).
  final UserSummary user;

  /// Button size.
  final NovaButtonSize size;

  /// Fill the available width.
  final bool expand;

  /// Called after a successful change.
  final VoidCallback? onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final me = ref.watch(currentUserProvider);
    if (me?.id == user.id) return const SizedBox.shrink();
    final l10n = context.l10n;
    final overrides = ref.watch(followOverridesProvider);
    final status = overrides[user.id] ?? followStatusOf(user.viewer);
    final followedBy = user.viewer?.isFollowedBy ?? false;

    final label = switch (status) {
      FollowStatus.none =>
        followedBy ? l10n.followBackAction : l10n.followAction,
      FollowStatus.following => l10n.followingAction,
      FollowStatus.requested => l10n.followRequestedAction,
    };
    final name = user.displayName.isEmpty ? user.username : user.displayName;

    Future<void> onPressed() async {
      unawaited(HapticFeedback.lightImpact());
      try {
        await ref
            .read(followOverridesProvider.notifier)
            .toggle(
              userId: user.id,
              isPrivate: user.isPrivate,
              current: status,
            );
        onChanged?.call();
      } on AppFailure catch (failure) {
        if (context.mounted) NovaSnack.failure(context, failure);
      }
    }

    return Semantics(
      container: true,
      button: true,
      excludeSemantics: true,
      label: l10n.followButtonSemantics(label, name),
      onTap: onPressed,
      child: NovaButton(
        label: label,
        size: size,
        expand: expand,
        variant: status == FollowStatus.none
            ? NovaButtonVariant.primary
            : NovaButtonVariant.secondary,
        onPressed: onPressed,
      ),
    );
  }
}
