import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/storage/account_snapshot.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/external_link.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/auth/presentation/widgets/verify_email_banner.dart';
import 'package:nova_app/features/chat/presentation/screens/chat_with_user_screen.dart';
import 'package:nova_app/features/chat/presentation/share/share_to_chat_sheet.dart';
import 'package:nova_app/features/profile/domain/profile_models.dart';
import 'package:nova_app/features/profile/presentation/profile_providers.dart';
import 'package:nova_app/features/profile/presentation/widgets/profile_header.dart';
import 'package:nova_app/shared/lists/paged_endpoints.dart';
import 'package:nova_app/shared/models/project_models.dart';
import 'package:nova_app/shared/share/share_flow.dart';
import 'package:nova_app/shared/social/follow_overrides.dart';
import 'package:nova_app/shared/social/social_repository.dart';
import 'package:nova_app/shared/video/feed_source.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';
import 'package:nova_app/shared/widgets/follow_button.dart';
import 'package:nova_app/shared/widgets/paged_list_sliver.dart';
import 'package:nova_app/shared/widgets/project_tile.dart';
import 'package:nova_app/shared/widgets/report_sheet.dart';
import 'package:nova_app/shared/widgets/video_grid.dart';

/// A profile screen. Without [username] it is the signed-in user's own
/// profile (the **Profile** tab); with one it is that user's public page
/// (`/u/:username`, which shows the own layout when it is the viewer).
class ProfileScreen extends ConsumerWidget {
  /// Creates the screen.
  const ProfileScreen({super.key, this.username});

  /// Username to show; `null` ⇒ the signed-in user.
  final String? username;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final me = ref.watch(currentUserProvider);
    final target = username ?? me?.username;
    final isOwn =
        me != null &&
        target != null &&
        me.username.toLowerCase() == target.toLowerCase();
    if (target == null) {
      return Scaffold(
        appBar: AppBar(title: Text(l10n.bottomBarProfile)),
        body: const SafeArea(
          child: MaxContentWidth(child: NovaProfileSkeleton()),
        ),
      );
    }
    final profile = ref.watch(profileProvider(target));
    return Scaffold(
      appBar: AppBar(
        title: Text(username == null ? l10n.bottomBarProfile : ''),
        actions: [
          if (isOwn) ...[
            IconButton(
              tooltip: l10n.profileShare,
              icon: const Icon(Icons.ios_share_rounded),
              onPressed: profile.value == null
                  ? null
                  : () => _share(context, ref, profile.requireValue),
            ),
            IconButton(
              tooltip: l10n.profileSettingsTooltip,
              icon: const Icon(Icons.settings_outlined),
              onPressed: () => context.push(AppRoutes.settings),
            ),
          ] else
            ?profile.value == null
                ? null
                : _MoreMenu(profile: profile.requireValue),
        ],
      ),
      body: SafeArea(
        child: MaxContentWidth(
          child: AsyncValueView<ProfileView>(
            value: profile,
            onRetry: () => ref.invalidate(profileProvider(target)),
            skeleton: const NovaProfileSkeleton(),
            errorBuilder: (failure) => failure is NotFoundFailure
                ? EmptyState(
                    icon: Icons.person_off_outlined,
                    title: l10n.profileNotFoundTitle,
                    message: l10n.profileNotFoundBody,
                    actionLabel: l10n.goHome,
                    onAction: () => context.go(AppRoutes.home),
                  )
                : null,
            data: (data) => ProfileBody(
              key: ValueKey(data.id),
              profile: data,
              isOwn: isOwn,
              onRefresh: () async {
                ref.invalidate(profileProvider(target));
                if (isOwn) {
                  await ref.read(authControllerProvider.notifier).refreshMe();
                }
              },
            ),
          ),
        ),
      ),
    );
  }
}

Future<void> _share(BuildContext context, WidgetRef ref, ProfileView profile) =>
    showShareFlow(
      context,
      ref,
      entity: ShareProfile(profile.id),
      username: profile.username,
    );

enum _MoreAction { share, report, block, unblock }

class _MoreMenu extends ConsumerWidget {
  const _MoreMenu({required this.profile});

  final ProfileView profile;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    Future<void> onSelected(_MoreAction action) async {
      final social = ref.read(socialRepositoryProvider);
      switch (action) {
        case _MoreAction.share:
          await _share(context, ref, profile);
        case _MoreAction.report:
          final sent = await showReportSheet(
            context,
            title: l10n.profileReportTitle(profile.username),
            onSubmit: (reason, details) async {
              try {
                await social.report(
                  profile.id,
                  reason: reason.apiValue,
                  details: details,
                );
                return null;
              } on AppFailure catch (failure) {
                return failure;
              }
            },
          );
          if (sent && context.mounted) {
            NovaSnack.success(context, l10n.reportSent);
          }
        case _MoreAction.block:
          final ok = await showNovaConfirmDialog(
            context: context,
            title: l10n.profileBlockTitle(profile.username),
            message: l10n.profileBlockBody,
            confirmLabel: l10n.profileBlock,
            destructive: true,
          );
          if (!ok || !context.mounted) return;
          await _changeBlock(context, ref, block: true);
        case _MoreAction.unblock:
          await _changeBlock(context, ref, block: false);
      }
    }

    return PopupMenuButton<_MoreAction>(
      tooltip: l10n.profileMore,
      onSelected: onSelected,
      itemBuilder: (_) => [
        PopupMenuItem(value: _MoreAction.share, child: Text(l10n.profileShare)),
        if (!profile.isBlocked)
          PopupMenuItem(
            value: _MoreAction.report,
            child: Text(l10n.profileReport),
          ),
        PopupMenuItem(
          value: profile.isBlocked ? _MoreAction.unblock : _MoreAction.block,
          child: Text(
            profile.isBlocked ? l10n.profileUnblock : l10n.profileBlock,
          ),
        ),
      ],
    );
  }

  Future<void> _changeBlock(
    BuildContext context,
    WidgetRef ref, {
    required bool block,
  }) async {
    final social = ref.read(socialRepositoryProvider);
    try {
      if (block) {
        await social.block(profile.id);
        // The saved feed may still hold their videos.
        unawaited(
          ref.read(accountSnapshotProvider).remove(AccountSnapshot.feed),
        );
      } else {
        await social.unblock(profile.id);
      }
      ref
          .read(followOverridesProvider.notifier)
          .record(profile.id, FollowStatus.none);
      ref.invalidate(profileProvider(profile.username));
    } on AppFailure catch (failure) {
      if (context.mounted) NovaSnack.failure(context, failure);
    }
  }
}

enum _ProfileTab { videos, projects, portfolio, about }

/// The scrollable body of a loaded profile: header, tabs and tab content.
class ProfileBody extends ConsumerStatefulWidget {
  /// Creates the body.
  const ProfileBody({
    required this.profile,
    required this.isOwn,
    required this.onRefresh,
    super.key,
  });

  /// Loaded profile.
  final ProfileView profile;

  /// Whether it is the viewer's own profile.
  final bool isOwn;

  /// Pull-to-refresh handler for the profile itself.
  final Future<void> Function() onRefresh;

  @override
  ConsumerState<ProfileBody> createState() => _ProfileBodyState();
}

class _ProfileBodyState extends ConsumerState<ProfileBody>
    with SingleTickerProviderStateMixin {
  late final TabController _tabs;

  @override
  void initState() {
    super.initState();
    _tabs = _buildTabs();
  }

  TabController _buildTabs() {
    final controller = TabController(
      length: _ProfileTab.values.length,
      vsync: this,
    );
    controller.addListener(() {
      if (!controller.indexIsChanging) setState(() {});
    });
    return controller;
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  _ProfileTab get _tab => _ProfileTab.values[_tabs.index];

  PagedEndpoint get _videos => ProfileEndpoints.videos(widget.profile.id);
  PagedEndpoint get _projects => ProfileEndpoints.projects(widget.profile.id);

  Future<void> _refresh() async {
    await widget.onRefresh();
    switch (_tab) {
      case _ProfileTab.videos:
        await ref.read(pagedVideosProvider(_videos).notifier).refresh();
      case _ProfileTab.projects:
        await ref.read(pagedProjectsProvider(_projects).notifier).refresh();
      case _ProfileTab.portfolio:
        ref.invalidate(portfolioProvider(widget.profile.id));
      case _ProfileTab.about:
        break;
    }
  }

  void _loadMore() {
    switch (_tab) {
      case _ProfileTab.videos:
        ref.read(pagedVideosProvider(_videos).notifier).loadMore();
      case _ProfileTab.projects:
        ref.read(pagedProjectsProvider(_projects).notifier).loadMore();
      case _ProfileTab.portfolio || _ProfileTab.about:
        break;
    }
  }

  bool get _canLoadMore => switch (_tab) {
    _ProfileTab.videos => ref.read(pagedVideosProvider(_videos)).canLoadMore,
    _ProfileTab.projects =>
      ref.read(pagedProjectsProvider(_projects)).canLoadMore,
    _ => false,
  };

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final profile = widget.profile;
    final overrides = ref.watch(followOverridesProvider);
    final serverStatus = followStatusOf(profile.viewer);
    final status = overrides[profile.id] ?? serverStatus;
    final followers =
        profile.followersCount +
        (status == FollowStatus.following ? 1 : 0) -
        (serverStatus == FollowStatus.following ? 1 : 0);
    final locked = !widget.isOwn && !profile.canViewContent;

    return RefreshIndicator(
      onRefresh: _refresh,
      child: LoadMoreOnScroll(
        canLoadMore: !locked && _canLoadMore,
        onLoadMore: _loadMore,
        child: CustomScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            if (widget.isOwn)
              const SliverToBoxAdapter(child: VerifyEmailBanner()),
            SliverToBoxAdapter(
              child: ProfileHeader(
                profile: profile,
                followersCount: followers < 0 ? 0 : followers,
                actions: widget.isOwn
                    ? _OwnActions(profile: profile)
                    : _OtherActions(profile: profile),
              ),
            ),
            if (profile.isBlocked)
              SliverFillRemaining(
                child: EmptyState(
                  icon: Icons.block_rounded,
                  title: l10n.profileBlockedTitle,
                  message: l10n.profileBlockedBody,
                ),
              )
            else if (locked)
              SliverFillRemaining(
                child: EmptyState(
                  icon: Icons.lock_outline_rounded,
                  title: l10n.profilePrivateTitle,
                  message: l10n.profilePrivateBody,
                ),
              )
            else ...[
              SliverPersistentHeader(
                pinned: true,
                delegate: _TabBarDelegate(
                  TabBar(
                    controller: _tabs,
                    tabs: [
                      Tab(text: l10n.profileTabVideos),
                      Tab(text: l10n.profileTabProjects),
                      Tab(text: l10n.profileTabPortfolio),
                      Tab(text: l10n.profileTabAbout),
                    ],
                  ),
                  color: context.colors.surface,
                ),
              ),
              _content(context),
            ],
          ],
        ),
      ),
    );
  }

  Widget _content(BuildContext context) {
    final l10n = context.l10n;
    final profile = widget.profile;
    switch (_tab) {
      case _ProfileTab.videos:
        final notifier = ref.read(pagedVideosProvider(_videos).notifier);
        return VideoGridSliver(
          state: ref.watch(pagedVideosProvider(_videos)),
          onRetry: notifier.retry,
          heroList: _videos,
          onVideoTap: (video) => context.push(
            AppRoutes.video(video.id),
            extra: VideoListSource(_videos, startVideoId: video.id),
          ),
          empty: EmptyState(
            icon: Icons.video_library_outlined,
            title: l10n.profileNoVideosTitle,
            message: widget.isOwn ? l10n.profileNoVideosOwn : null,
            actionLabel: widget.isOwn ? l10n.emptyCreateVideo : null,
            onAction: widget.isOwn
                ? () => context.push(AppRoutes.create)
                : null,
          ),
        );
      case _ProfileTab.projects:
        final notifier = ref.read(pagedProjectsProvider(_projects).notifier);
        return PagedListSliver<ProjectView>(
          state: ref.watch(pagedProjectsProvider(_projects)),
          onRetry: notifier.retry,
          itemBuilder: (_, project) => ProjectTile(project: project),
          empty: EmptyState(
            icon: Icons.work_outline_rounded,
            title: l10n.profileNoProjectsTitle,
            message: widget.isOwn ? l10n.profileNoProjectsOwn : null,
            actionLabel: widget.isOwn ? l10n.projectCreate : null,
            onAction: widget.isOwn
                ? () => context.push(AppRoutes.projectNew)
                : null,
          ),
        );
      case _ProfileTab.portfolio:
        return SliverToBoxAdapter(
          child: _PortfolioTab(userId: profile.id, isOwn: widget.isOwn),
        );
      case _ProfileTab.about:
        return SliverToBoxAdapter(child: _AboutTab(profile: profile));
    }
  }
}

class _TabBarDelegate extends SliverPersistentHeaderDelegate {
  _TabBarDelegate(this.tabBar, {required this.color});

  final TabBar tabBar;
  final Color color;

  @override
  double get minExtent => tabBar.preferredSize.height;

  @override
  double get maxExtent => tabBar.preferredSize.height;

  @override
  Widget build(
    BuildContext context,
    double shrinkOffset,
    bool overlapsContent,
  ) => ColoredBox(color: color, child: tabBar);

  @override
  bool shouldRebuild(_TabBarDelegate oldDelegate) =>
      oldDelegate.tabBar != tabBar || oldDelegate.color != color;
}

class _OtherActions extends ConsumerWidget {
  const _OtherActions({required this.profile});

  final ProfileView profile;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (profile.isBlocked) {
      return NovaButton(
        label: context.l10n.profileUnblock,
        variant: NovaButtonVariant.secondary,
        onPressed: () async {
          try {
            await ref.read(socialRepositoryProvider).unblock(profile.id);
            ref.invalidate(profileProvider(profile.username));
          } on AppFailure catch (failure) {
            if (context.mounted) NovaSnack.failure(context, failure);
          }
        },
      );
    }
    return Row(
      children: [
        Expanded(child: FollowButton(user: profile.summary, expand: true)),
        const SizedBox(width: NovaSpacing.sm),
        Expanded(
          child: NovaButton(
            label: context.l10n.profileMessage,
            variant: NovaButtonVariant.secondary,
            icon: Icons.chat_bubble_outline_rounded,
            onPressed: () => openConversationWithUser(context, profile.id),
          ),
        ),
      ],
    );
  }
}

class _OwnActions extends ConsumerWidget {
  const _OwnActions({required this.profile});

  final ProfileView profile;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    Widget shortcut(IconData icon, String label, String route) => NovaChip(
      label: label,
      icon: icon,
      onSelected: (_) => context.push(route),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        NovaButton(
          label: l10n.profileEditAction,
          variant: NovaButtonVariant.secondary,
          icon: Icons.edit_outlined,
          onPressed: () => context.push(AppRoutes.editProfile),
        ),
        const SizedBox(height: NovaSpacing.sm),
        Wrap(
          spacing: NovaSpacing.sm,
          runSpacing: NovaSpacing.xs,
          children: [
            shortcut(
              Icons.bookmark_border_rounded,
              l10n.profileSaved,
              AppRoutes.savedVideos,
            ),
            shortcut(
              Icons.favorite_border_rounded,
              l10n.profileLiked,
              AppRoutes.likedVideos,
            ),
            shortcut(
              Icons.drafts_outlined,
              l10n.profileDrafts,
              AppRoutes.createDrafts,
            ),
            if (profile.isPrivate)
              shortcut(
                Icons.person_add_alt_outlined,
                l10n.profileFollowRequests,
                AppRoutes.followRequests,
              ),
            shortcut(
              Icons.insights_outlined,
              l10n.analyticsTitle,
              AppRoutes.analytics,
            ),
          ],
        ),
      ],
    );
  }
}

class _PortfolioTab extends ConsumerWidget {
  const _PortfolioTab({required this.userId, required this.isOwn});

  final String userId;
  final bool isOwn;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    return AsyncValueView<PortfolioView>(
      value: ref.watch(portfolioProvider(userId)),
      onRetry: () => ref.invalidate(portfolioProvider(userId)),
      skeleton: const Column(
        children: [NovaSkeletonListTile(), NovaSkeletonListTile()],
      ),
      data: (data) {
        if (data.links.isEmpty && data.featuredProjects.isEmpty) {
          return EmptyState(
            icon: Icons.folder_open_rounded,
            title: l10n.profileNoPortfolioTitle,
            message: isOwn ? l10n.profileNoPortfolioOwn : null,
            actionLabel: isOwn ? l10n.portfolioManage : null,
            onAction: isOwn
                ? () => context.push(AppRoutes.portfolioLinks)
                : null,
          );
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (isOwn)
              Align(
                alignment: AlignmentDirectional.centerEnd,
                child: TextButton(
                  onPressed: () => context.push(AppRoutes.portfolioLinks),
                  child: Text(l10n.portfolioManage),
                ),
              ),
            for (final link in data.links)
              ListTile(
                minTileHeight: 56,
                leading: const Icon(Icons.link_rounded),
                title: Text(link.title),
                subtitle: Text(
                  link.url,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                onTap: () => openExternalUrl(context, link.url),
              ),
            for (final project in data.featuredProjects)
              ProjectTile(project: project),
          ],
        );
      },
    );
  }
}

class _AboutTab extends StatelessWidget {
  const _AboutTab({required this.profile});

  final ProfileView profile;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final bio = profile.bio?.trim() ?? '';
    Widget chips(String title, List<String> values) => values.isEmpty
        ? const SizedBox.shrink()
        : Padding(
            padding: const EdgeInsets.only(bottom: NovaSpacing.lg),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: context.text.titleSmall),
                const SizedBox(height: NovaSpacing.xs),
                Wrap(
                  spacing: NovaSpacing.sm,
                  runSpacing: NovaSpacing.xs,
                  children: [for (final v in values) NovaTag(label: v)],
                ),
              ],
            ),
          );
    return Padding(
      padding: const EdgeInsets.all(NovaSpacing.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            bio.isEmpty ? l10n.profileNoBio : bio,
            style: context.text.bodyMedium?.copyWith(
              color: bio.isEmpty ? context.colors.onSurfaceVariant : null,
            ),
          ),
          const SizedBox(height: NovaSpacing.lg),
          chips(l10n.profileSkills, profile.skills),
          chips(l10n.profileInterests, profile.interests),
          if (profile.createdAt != null)
            Text(
              l10n.profileJoined(
                MaterialLocalizations.of(context)
                    .formatMonthYear(profile.createdAt!.toLocal()),
              ),
              style: context.text.bodySmall?.copyWith(
                color: context.colors.onSurfaceVariant,
              ),
            ),
        ],
      ),
    );
  }
}
