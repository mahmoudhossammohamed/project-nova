import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/shared/models/user_summary.dart';

/// A person row: avatar, name, `@username`, optional [trailing] action.
/// Tapping the row opens the profile.
class UserTile extends StatelessWidget {
  /// Creates the row.
  const UserTile({required this.user, super.key, this.trailing, this.onTap});

  /// The account.
  final UserSummary user;

  /// Right-hand action (e.g. a `FollowButton`).
  final Widget? trailing;

  /// Overrides the default "open profile".
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final name = user.displayName.isEmpty ? user.username : user.displayName;
    return ListTile(
      minTileHeight: NovaSizes.minTapTarget + 8,
      contentPadding: const EdgeInsetsDirectional.symmetric(
        horizontal: NovaSpacing.lg,
      ),
      leading: NovaAvatar(
        name: name,
        imageUrl: user.avatarUrl,
        size: 44,
        isVerified: user.isVerified,
      ),
      title: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis),
      subtitle: Directionality(
        textDirection: TextDirection.ltr,
        child: Align(
          alignment: AlignmentDirectional.centerStart,
          child: Text(
            '@${user.username}',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: context.text.bodySmall?.copyWith(
              color: context.colors.onSurfaceVariant,
            ),
          ),
        ),
      ),
      trailing: trailing,
      onTap: onTap ?? () => context.push(AppRoutes.user(user.username)),
    );
  }
}
