import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/external_link.dart';
import 'package:nova_app/core/utils/number_format.dart';
import 'package:nova_app/features/profile/domain/profile_models.dart';
import 'package:nova_app/shared/models/profile_fields.dart';

/// Cover, avatar, identity, counters, bio and chips of a profile.
/// Actions (follow/edit/…) are passed in as [actions].
class ProfileHeader extends StatelessWidget {
  /// Creates the header.
  const ProfileHeader({
    required this.profile,
    required this.followersCount,
    required this.actions,
    super.key,
  });

  /// Profile to show.
  final ProfileView profile;

  /// Followers counter (already adjusted for optimistic follow state).
  final int followersCount;

  /// Action row below the counters.
  final Widget actions;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final text = context.text;
    final colors = context.colors;
    final name = profile.displayName.isEmpty
        ? profile.username
        : profile.displayName;
    final bio = profile.bio?.trim() ?? '';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(
          height: 150,
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              Positioned.fill(
                child: ExcludeSemantics(
                  child: profile.coverUrl == null
                      ? DecoratedBox(
                          decoration: BoxDecoration(
                            gradient: LinearGradient(
                              colors: [
                                colors.primaryContainer,
                                colors.secondaryContainer,
                              ],
                            ),
                          ),
                        )
                      : NovaNetworkImage(url: profile.coverUrl!),
                ),
              ),
              PositionedDirectional(
                start: NovaSpacing.lg,
                bottom: -40,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(color: colors.surface, width: 4),
                  ),
                  child: NovaAvatar(
                    name: name,
                    imageUrl: profile.avatarUrl,
                    size: 88,
                    isVerified: profile.isVerified,
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 48),
        Padding(
          padding: const EdgeInsetsDirectional.symmetric(
            horizontal: NovaSpacing.lg,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Semantics(
                header: true,
                child: Row(
                  children: [
                    Flexible(
                      child: Text(
                        name,
                        style: text.titleLarge,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (profile.isVerified) ...[
                      const SizedBox(width: NovaSpacing.xs),
                      Icon(
                        Icons.verified_rounded,
                        size: 20,
                        color: colors.primary,
                        semanticLabel: l10n.profileVerified,
                      ),
                    ],
                    if (profile.isPrivate) ...[
                      const SizedBox(width: NovaSpacing.xs),
                      Icon(
                        Icons.lock_outline_rounded,
                        size: 18,
                        color: colors.onSurfaceVariant,
                        semanticLabel: l10n.profilePrivateBadge,
                      ),
                    ],
                  ],
                ),
              ),
              Directionality(
                textDirection: TextDirection.ltr,
                child: Text(
                  '@${profile.username}',
                  style: text.bodyMedium?.copyWith(
                    color: colors.onSurfaceVariant,
                  ),
                ),
              ),
              if ((profile.professionalTitle ?? '').isNotEmpty)
                Padding(
                  padding: const EdgeInsetsDirectional.only(
                    top: NovaSpacing.xs,
                  ),
                  child: Text(
                    profile.professionalTitle!,
                    style: text.titleSmall?.copyWith(color: colors.primary),
                  ),
                ),
              const SizedBox(height: NovaSpacing.md),
              Row(
                children: [
                  _Stat(
                    value: followersCount,
                    label: l10n.profileFollowers,
                    onTap: profile.canViewContent
                        ? () => context.push(
                            AppRoutes.userFollowers(profile.username),
                          )
                        : null,
                  ),
                  _Stat(
                    value: profile.followingCount,
                    label: l10n.profileFollowing,
                    onTap: profile.canViewContent
                        ? () => context.push(
                            AppRoutes.userFollowing(profile.username),
                          )
                        : null,
                  ),
                  _Stat(value: profile.videosCount, label: l10n.profileVideos),
                  _Stat(value: profile.likesReceived, label: l10n.profileLikes),
                ],
              ),
              if (bio.isNotEmpty) ...[
                const SizedBox(height: NovaSpacing.md),
                Text(bio, style: text.bodyMedium),
              ],
              _InfoLines(profile: profile),
              if (profile.mutualFollowersCount > 0) ...[
                const SizedBox(height: NovaSpacing.sm),
                _MutualFollowers(profile: profile),
              ],
              const SizedBox(height: NovaSpacing.md),
              actions,
              const SizedBox(height: NovaSpacing.sm),
            ],
          ),
        ),
      ],
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.value, required this.label, this.onTap});

  final int value;
  final String label;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final locale = l10n.localeName;
    return Expanded(
      child: Semantics(
        container: true,
        button: onTap != null,
        label: l10n.profileStatSemantics(
          formatCount(value, locale: locale),
          label,
        ),
        excludeSemantics: true,
        onTap: onTap,
        child: InkWell(
          onTap: onTap,
          borderRadius: NovaRadii.mdAll,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  formatCompactCount(value, locale: locale),
                  style: context.text.titleMedium,
                ),
                Text(
                  label,
                  style: context.text.labelSmall?.copyWith(
                    color: context.colors.onSurfaceVariant,
                  ),
                  textAlign: TextAlign.center,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _InfoLines extends StatelessWidget {
  const _InfoLines({required this.profile});

  final ProfileView profile;

  @override
  Widget build(BuildContext context) {
    final location = profile.location ?? '';
    final website = profile.website ?? '';
    if (location.isEmpty && website.isEmpty && profile.socialLinks.isEmpty) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsetsDirectional.only(top: NovaSpacing.sm),
      child: Wrap(
        spacing: NovaSpacing.md,
        children: [
          if (location.isNotEmpty)
            _IconText(icon: Icons.place_outlined, text: location),
          if (website.isNotEmpty)
            _IconText(
              icon: Icons.link_rounded,
              text: website.replaceFirst(RegExp('^https?://'), ''),
              onTap: () => openExternalUrl(context, website),
            ),
          for (final SocialLink link in profile.socialLinks)
            _IconText(
              icon: Icons.open_in_new_rounded,
              text: link.platform,
              onTap: () => openExternalUrl(context, link.url),
            ),
        ],
      ),
    );
  }
}

class _IconText extends StatelessWidget {
  const _IconText({required this.icon, required this.text, this.onTap});

  final IconData icon;
  final String text;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final color = onTap == null
        ? context.colors.onSurfaceVariant
        : context.colors.primary;
    final child = ConstrainedBox(
      constraints: BoxConstraints(minHeight: onTap == null ? 0 : 48),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 16, color: color),
          const SizedBox(width: NovaSpacing.xs),
          Flexible(
            child: Text(
              text,
              style: context.text.bodySmall?.copyWith(color: color),
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ],
      ),
    );
    return onTap == null
        ? child
        : Semantics(
            button: true,
            link: true,
            child: InkWell(onTap: onTap, child: child),
          );
  }
}

class _MutualFollowers extends StatelessWidget {
  const _MutualFollowers({required this.profile});

  final ProfileView profile;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final names = profile.mutualFollowersPreview
        .take(2)
        .map((u) => u.displayName.isEmpty ? u.username : u.displayName)
        .toList();
    return Row(
      children: [
        for (final u in profile.mutualFollowersPreview.take(3))
          Padding(
            padding: const EdgeInsetsDirectional.only(end: NovaSpacing.xxs),
            child: NovaAvatar(
              name: u.displayName,
              imageUrl: u.avatarUrl,
              size: 24,
            ),
          ),
        const SizedBox(width: NovaSpacing.xs),
        Expanded(
          child: Text(
            names.isEmpty
                ? l10n.profileMutualCount(profile.mutualFollowersCount)
                : l10n.profileMutualNamed(
                    names.join(', '),
                    profile.mutualFollowersCount - names.length,
                  ),
            style: context.text.bodySmall?.copyWith(
              color: context.colors.onSurfaceVariant,
            ),
          ),
        ),
      ],
    );
  }
}
