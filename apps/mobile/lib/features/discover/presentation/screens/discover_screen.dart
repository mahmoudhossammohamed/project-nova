import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/discover/domain/discover_models.dart';
import 'package:nova_app/features/discover/presentation/discover_providers.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';
import 'package:nova_app/shared/widgets/follow_button.dart';
import 'package:nova_app/shared/widgets/user_tile.dart';
import 'package:nova_app/shared/widgets/video_grid.dart';

/// The **Discover** tab: search entry, categories, trending hashtags,
/// popular creators and trending videos.
class DiscoverScreen extends ConsumerWidget {
  /// Creates the screen.
  const DiscoverScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final overview = ref.watch(discoverOverviewProvider);
    return Scaffold(
      appBar: AppBar(title: Text(l10n.bottomBarDiscover)),
      body: SafeArea(
        child: MaxContentWidth(
          child: Column(
            children: [
              const _SearchEntry(),
              Expanded(
                child: AsyncValueView<DiscoverOverview>(
                  value: overview,
                  onRetry: () => ref.invalidate(discoverOverviewProvider),
                  skeleton: const _DiscoverSkeleton(),
                  data: (data) => RefreshIndicator(
                    onRefresh: ref
                        .read(discoverOverviewProvider.notifier)
                        .refresh,
                    child: data.isEmpty
                        ? ListView(
                            physics: const AlwaysScrollableScrollPhysics(),
                            children: [
                              SizedBox(
                                height: 420,
                                child: EmptyState(
                                  icon: Icons.explore_outlined,
                                  title: l10n.discoverEmptyTitle,
                                  message: l10n.discoverEmptyBody,
                                  actionLabel: l10n.feedRefresh,
                                  onAction: ref
                                      .read(discoverOverviewProvider.notifier)
                                      .refresh,
                                ),
                              ),
                            ],
                          )
                        : _DiscoverBody(data: data),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _SearchEntry extends StatelessWidget {
  const _SearchEntry();

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Padding(
      padding: const EdgeInsetsDirectional.fromSTEB(
        NovaSpacing.lg,
        NovaSpacing.sm,
        NovaSpacing.lg,
        NovaSpacing.sm,
      ),
      child: Semantics(
        button: true,
        label: l10n.searchTitle,
        excludeSemantics: true,
        onTap: () => context.push(AppRoutes.search),
        child: InkWell(
          borderRadius: BorderRadius.circular(NovaRadii.full),
          onTap: () => context.push(AppRoutes.search),
          child: Container(
            constraints: const BoxConstraints(minHeight: 48),
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: NovaSpacing.lg,
            ),
            decoration: BoxDecoration(
              color: context.colors.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(NovaRadii.full),
            ),
            child: Row(
              children: [
                Icon(
                  Icons.search_rounded,
                  color: context.colors.onSurfaceVariant,
                ),
                const SizedBox(width: NovaSpacing.sm),
                Expanded(
                  child: Text(
                    l10n.searchHint,
                    style: context.text.bodyLarge?.copyWith(
                      color: context.colors.onSurfaceVariant,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader({required this.title, this.onSeeAll});

  final String title;
  final VoidCallback? onSeeAll;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsetsDirectional.fromSTEB(
      NovaSpacing.lg,
      NovaSpacing.lg,
      NovaSpacing.sm,
      NovaSpacing.xs,
    ),
    child: Row(
      children: [
        Expanded(
          child: Semantics(
            header: true,
            child: Text(title, style: context.text.titleMedium),
          ),
        ),
        if (onSeeAll != null)
          TextButton(onPressed: onSeeAll, child: Text(context.l10n.seeAll)),
      ],
    ),
  );
}

class _DiscoverBody extends StatelessWidget {
  const _DiscoverBody({required this.data});

  final DiscoverOverview data;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return CustomScrollView(
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        if (data.categories.isNotEmpty) ...[
          SliverToBoxAdapter(
            child: _SectionHeader(title: l10n.discoverCategories),
          ),
          SliverToBoxAdapter(
            child: SizedBox(
              height: 56,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsetsDirectional.symmetric(
                  horizontal: NovaSpacing.lg,
                ),
                itemCount: data.categories.length,
                separatorBuilder: (_, _) =>
                    const SizedBox(width: NovaSpacing.sm),
                itemBuilder: (context, i) {
                  final category = data.categories[i];
                  return Center(
                    child: NovaChip(
                      label: category.name,
                      onSelected: (_) =>
                          context.push(AppRoutes.category(category.slug)),
                    ),
                  );
                },
              ),
            ),
          ),
        ],
        if (data.trendingHashtags.isNotEmpty) ...[
          SliverToBoxAdapter(
            child: _SectionHeader(title: l10n.discoverTrendingHashtags),
          ),
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsetsDirectional.symmetric(
                horizontal: NovaSpacing.lg,
              ),
              child: Wrap(
                spacing: NovaSpacing.sm,
                runSpacing: NovaSpacing.xs,
                children: [
                  for (final tag in data.trendingHashtags)
                    NovaChip(
                      label: '#${tag.tag}',
                      icon: Icons.tag_rounded,
                      onSelected: (_) =>
                          context.push(AppRoutes.hashtag(tag.tag)),
                    ),
                ],
              ),
            ),
          ),
        ],
        if (data.popularCreators.isNotEmpty) ...[
          SliverToBoxAdapter(
            child: _SectionHeader(
              title: l10n.discoverPopularCreators,
              onSeeAll: () => context.push(AppRoutes.popularCreators),
            ),
          ),
          SliverList.builder(
            itemCount: data.popularCreators.length.clamp(0, 5),
            itemBuilder: (context, i) {
              final user = data.popularCreators[i];
              return UserTile(
                user: user,
                trailing: FollowButton(user: user),
              );
            },
          ),
        ],
        if (data.trendingVideos.isNotEmpty) ...[
          SliverToBoxAdapter(
            child: _SectionHeader(
              title: l10n.discoverTrendingVideos,
              onSeeAll: () => context.push(AppRoutes.trendingVideos),
            ),
          ),
          SliverPadding(
            padding: const EdgeInsetsDirectional.fromSTEB(
              NovaSpacing.sm,
              0,
              NovaSpacing.sm,
              NovaSpacing.xxl,
            ),
            sliver: SliverGrid.builder(
              gridDelegate: videoGridDelegate(context),
              itemCount: data.trendingVideos.length,
              itemBuilder: (context, i) {
                final video = data.trendingVideos[i];
                return VideoThumbnailCard(
                  thumbnailUrl: video.playback.thumbnailUrl,
                  duration: video.duration,
                  viewCount: video.stats.views,
                  caption: video.caption,
                  onTap: () => context.push(AppRoutes.video(video.id)),
                );
              },
            ),
          ),
        ],
      ],
    );
  }
}

class _DiscoverSkeleton extends StatelessWidget {
  const _DiscoverSkeleton();

  @override
  Widget build(BuildContext context) => const NovaShimmer(
    child: Padding(
      padding: EdgeInsets.all(NovaSpacing.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          NovaSkeleton(height: 36, width: 220),
          SizedBox(height: NovaSpacing.lg),
          NovaSkeleton(height: 32),
          SizedBox(height: NovaSpacing.xl),
          NovaSkeletonLines(lines: 4),
          SizedBox(height: NovaSpacing.xl),
          Expanded(child: NovaSkeleton.expand(radius: 12)),
        ],
      ),
    ),
  );
}
