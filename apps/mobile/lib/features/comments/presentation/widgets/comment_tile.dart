import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/number_format.dart';
import 'package:nova_app/core/utils/relative_time.dart';
import 'package:nova_app/features/comments/presentation/controllers/comments_controller.dart';
import 'package:nova_app/shared/models/comment_view.dart';

/// Menu entries of a comment.
enum CommentMenuAction {
  /// Delete (author, video owner, moderators).
  delete,

  /// Report to moderators.
  report,
}

/// One comment (or reply): avatar, author, age, body, like / reply / more.
///
/// Stateless: every action is a callback so the sheet owns the behaviour.
/// All controls are ≥ 48 dp and carry semantic labels.
class CommentTile extends StatelessWidget {
  /// Creates the tile.
  const CommentTile({
    required this.comment,
    required this.onLike,
    required this.onReply,
    required this.onMenu,
    super.key,
    this.isReply = false,
    this.onAuthorTap,
  });

  /// The comment.
  final CommentView comment;

  /// Reply nested under a top-level comment (smaller avatar, indented by the
  /// parent).
  final bool isReply;

  /// Like toggle.
  final VoidCallback onLike;

  /// Start replying.
  final VoidCallback onReply;

  /// Menu selection.
  final ValueChanged<CommentMenuAction> onMenu;

  /// Opens the author's profile.
  final VoidCallback? onAuthorTap;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final text = context.text;
    final scheme = context.colors;
    final locale = Localizations.localeOf(context).toLanguageTag();
    final sending = comment.id.startsWith(localCommentPrefix);
    final created = comment.createdAt;

    if (comment.isRemoved) {
      return Padding(
        padding: const EdgeInsetsDirectional.symmetric(
          horizontal: NovaSpacing.lg,
          vertical: NovaSpacing.md,
        ),
        child: Text(
          l10n.commentRemoved,
          style: text.bodyMedium?.copyWith(
            color: scheme.onSurfaceVariant,
            fontStyle: FontStyle.italic,
          ),
        ),
      );
    }

    final replyTo = comment.replyTo;
    return Opacity(
      opacity: sending ? 0.6 : 1,
      child: Padding(
        padding: const EdgeInsetsDirectional.fromSTEB(
          NovaSpacing.lg,
          NovaSpacing.sm,
          NovaSpacing.xs,
          NovaSpacing.xs,
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            GestureDetector(
              onTap: onAuthorTap,
              child: NovaAvatar(
                name: comment.author.displayName,
                imageUrl: comment.author.avatarUrl,
                size: isReply ? 28 : 36,
                isVerified: comment.author.isVerified,
              ),
            ),
            const SizedBox(width: NovaSpacing.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(
                          text: '@${comment.author.username}',
                          style: text.labelLarge?.copyWith(
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                        if (created != null)
                          TextSpan(
                            text:
                                '  ${sending ? l10n.commentSending : formatRelativeTime(l10n, created)}',
                            style: text.labelMedium?.copyWith(
                              color: scheme.onSurfaceVariant,
                            ),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: NovaSpacing.xxs),
                  Text.rich(
                    TextSpan(
                      children: [
                        if (replyTo != null)
                          TextSpan(
                            text: '@${replyTo.username} ',
                            style: text.bodyMedium?.copyWith(
                              color: scheme.primary,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        TextSpan(text: comment.body),
                      ],
                    ),
                    style: text.bodyMedium,
                  ),
                  Row(
                    children: [
                      _ActionButton(
                        icon: comment.viewer.liked
                            ? Icons.favorite_rounded
                            : Icons.favorite_border_rounded,
                        color: comment.viewer.liked
                            ? context.nova.like
                            : scheme.onSurfaceVariant,
                        label: formatCompactCount(
                          comment.likesCount,
                          locale: locale,
                        ),
                        semantics: l10n.commentLikeSemantics(
                          comment.likesCount,
                        ),
                        toggled: comment.viewer.liked,
                        onTap: sending ? null : onLike,
                      ),
                      _ActionButton(
                        icon: Icons.reply_rounded,
                        color: scheme.onSurfaceVariant,
                        label: l10n.commentReply,
                        semantics: l10n.commentReplySemantics(
                          comment.author.username,
                        ),
                        onTap: sending ? null : onReply,
                      ),
                    ],
                  ),
                ],
              ),
            ),
            if (!sending)
              PopupMenuButton<CommentMenuAction>(
                tooltip: l10n.commentMoreOptions,
                icon: Icon(
                  Icons.more_vert_rounded,
                  color: scheme.onSurfaceVariant,
                ),
                onSelected: onMenu,
                itemBuilder: (context) => [
                  if (comment.viewer.canDelete)
                    PopupMenuItem(
                      value: CommentMenuAction.delete,
                      child: Text(l10n.commentDelete),
                    ),
                  PopupMenuItem(
                    value: CommentMenuAction.report,
                    child: Text(l10n.commentReport),
                  ),
                ],
              )
            else
              const SizedBox(width: NovaSizes.minTapTarget),
          ],
        ),
      ),
    );
  }
}

class _ActionButton extends StatelessWidget {
  const _ActionButton({
    required this.icon,
    required this.color,
    required this.label,
    required this.semantics,
    required this.onTap,
    this.toggled = false,
  });

  final IconData icon;
  final Color color;
  final String label;
  final String semantics;
  final bool toggled;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      toggled: toggled,
      label: semantics,
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        onTap: onTap,
        borderRadius: NovaRadii.smAll,
        child: ConstrainedBox(
          constraints: const BoxConstraints(
            minHeight: NovaSizes.minTapTarget,
            minWidth: NovaSizes.minTapTarget,
          ),
          child: Padding(
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: NovaSpacing.sm,
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(icon, size: 18, color: color),
                const SizedBox(width: NovaSpacing.xs),
                Text(
                  label,
                  style: context.text.labelMedium?.copyWith(color: color),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
