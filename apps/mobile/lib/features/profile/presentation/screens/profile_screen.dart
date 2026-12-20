import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/number_format.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/auth/presentation/widgets/verify_email_banner.dart';
import 'package:nova_app/shared/models/me_view.dart';

/// The **Profile** tab: the signed-in user's own data from `GET /me`
/// (avatar, name, @username, verified badge, counters, bio). Pull to refresh
/// re-fetches `/me` through [AuthController.refreshMe].
///
/// The user's videos/projects grid is built in a later wave (see
/// `profileContentHint`).
class ProfileScreen extends ConsumerWidget {
  /// Creates the screen.
  const ProfileScreen({super.key});

  Future<void> _refresh(BuildContext context, WidgetRef ref) async {
    try {
      await ref.read(authControllerProvider.notifier).refreshMe();
    } on AppFailure catch (failure) {
      if (context.mounted) NovaSnack.failure(context, failure);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final user = ref.watch(currentUserProvider);

    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.bottomBarProfile),
        actions: [
          IconButton(
            tooltip: l10n.profileSettingsTooltip,
            icon: const Icon(Icons.settings_outlined),
            onPressed: () => context.push(AppRoutes.settings),
          ),
        ],
      ),
      body: user == null
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: () => _refresh(context, ref),
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: NovaSpacing.page.add(
                  const EdgeInsets.symmetric(vertical: NovaSpacing.lg),
                ),
                children: [MaxContentWidth(child: _ProfileBody(user: user))],
              ),
            ),
    );
  }
}

class _ProfileBody extends StatelessWidget {
  const _ProfileBody({required this.user});

  final MeView user;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final text = context.text;
    final colors = context.colors;
    final bio = user.profile.bio?.trim();
    final counts = user.counts;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const VerifyEmailBanner(),
        Column(
          children: [
            NovaAvatar(
              name: user.name,
              imageUrl: user.profile.avatarUrl,
              size: 96,
              isVerified: user.isVerified,
            ),
            const SizedBox(height: NovaSpacing.md),
            Semantics(
              header: true,
              child: Text(
                user.name,
                style: text.headlineSmall,
                textAlign: TextAlign.center,
              ),
            ),
            const SizedBox(height: NovaSpacing.xxs),
            Directionality(
              textDirection: TextDirection.ltr,
              child: Text(
                '@${user.username}',
                style: text.bodyLarge?.copyWith(color: colors.onSurfaceVariant),
              ),
            ),
          ],
        ),
        const SizedBox(height: NovaSpacing.xl),
        Row(
          children: [
            _Stat(value: counts.followers, label: l10n.profileFollowers),
            _Stat(value: counts.following, label: l10n.profileFollowing),
            _Stat(value: counts.videos, label: l10n.profileVideos),
            _Stat(value: counts.likesReceived, label: l10n.profileLikes),
          ],
        ),
        const SizedBox(height: NovaSpacing.xl),
        Text(
          bio == null || bio.isEmpty ? l10n.profileNoBio : bio,
          style: text.bodyMedium?.copyWith(
            color: bio == null || bio.isEmpty ? colors.onSurfaceVariant : null,
          ),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: NovaSpacing.xxl),
        NovaCard(
          child: Row(
            children: [
              ExcludeSemantics(
                child: Icon(
                  Icons.video_library_outlined,
                  color: colors.onSurfaceVariant,
                ),
              ),
              const SizedBox(width: NovaSpacing.md),
              Expanded(
                child: Text(
                  l10n.profileContentHint,
                  style: text.bodyMedium?.copyWith(
                    color: colors.onSurfaceVariant,
                  ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.value, required this.label});

  final int value;
  final String label;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final locale = l10n.localeName;
    return Expanded(
      child: Semantics(
        container: true,
        label: l10n.profileStatSemantics(
          formatCount(value, locale: locale),
          label,
        ),
        excludeSemantics: true,
        child: Column(
          children: [
            Text(
              formatCompactCount(value, locale: locale),
              style: context.text.titleLarge,
            ),
            const SizedBox(height: NovaSpacing.xxs),
            Text(
              label,
              style: context.text.labelMedium?.copyWith(
                color: context.colors.onSurfaceVariant,
              ),
              textAlign: TextAlign.center,
            ),
          ],
        ),
      ),
    );
  }
}
