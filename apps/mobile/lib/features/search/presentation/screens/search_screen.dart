import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/discover/presentation/discover_providers.dart';
import 'package:nova_app/features/search/domain/search_models.dart';
import 'package:nova_app/features/search/presentation/search_providers.dart';
import 'package:nova_app/shared/lists/paged_endpoints.dart';
import 'package:nova_app/shared/models/project_models.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';
import 'package:nova_app/shared/widgets/follow_button.dart';
import 'package:nova_app/shared/widgets/project_tile.dart';
import 'package:nova_app/shared/widgets/user_tile.dart';
import 'package:nova_app/shared/widgets/video_grid.dart';

String _typeLabel(BuildContext context, SearchType type) {
  final l10n = context.l10n;
  return switch (type) {
    SearchType.all => l10n.searchTabAll,
    SearchType.users => l10n.searchTabUsers,
    SearchType.videos => l10n.searchTabVideos,
    SearchType.hashtags => l10n.searchTabHashtags,
    SearchType.categories => l10n.searchTabCategories,
    SearchType.projects => l10n.searchTabProjects,
  };
}

/// Unified search: history/trending when empty, live suggestions, result
/// tabs and filters.
class SearchScreen extends ConsumerStatefulWidget {
  /// Creates the screen; [initialQuery] runs immediately.
  const SearchScreen({super.key, this.initialQuery});

  /// Optional query to search on open.
  final String? initialQuery;

  @override
  ConsumerState<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends ConsumerState<SearchScreen> {
  final _controller = TextEditingController();
  final _focus = FocusNode();

  @override
  void initState() {
    super.initState();
    final initial = widget.initialQuery;
    if (initial != null && initial.trim().isNotEmpty) {
      _controller.text = initial;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _submit(initial);
      });
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    _focus.dispose();
    super.dispose();
  }

  void _submit(String query) {
    _controller.value = TextEditingValue(
      text: query,
      selection: TextSelection.collapsed(offset: query.length),
    );
    _focus.unfocus();
    ref.read(searchControllerProvider.notifier).submit(query);
  }

  Future<void> _openFilters(SearchFilters current) async {
    final result = await showNovaBottomSheet<SearchFilters>(
      context: context,
      builder: (_) => _FiltersSheet(initial: current),
    );
    if (result != null) {
      ref.read(searchControllerProvider.notifier).applyFilters(result);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final state = ref.watch(searchControllerProvider);
    final request = state.request;
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: TextField(
          controller: _controller,
          focusNode: _focus,
          autofocus: widget.initialQuery == null,
          textInputAction: TextInputAction.search,
          onChanged: ref.read(searchControllerProvider.notifier).onTextChanged,
          onSubmitted: _submit,
          decoration: InputDecoration(
            hintText: l10n.searchHint,
            border: InputBorder.none,
            enabledBorder: InputBorder.none,
            focusedBorder: InputBorder.none,
            filled: false,
            suffixIcon: state.text.isEmpty
                ? null
                : IconButton(
                    tooltip: l10n.searchClearField,
                    icon: const Icon(Icons.close_rounded),
                    onPressed: () {
                      _controller.clear();
                      ref.read(searchControllerProvider.notifier).clear();
                      _focus.requestFocus();
                    },
                  ),
          ),
        ),
        actions: [
          Stack(
            alignment: AlignmentDirectional.topEnd,
            children: [
              IconButton(
                tooltip: l10n.searchFilters,
                icon: const Icon(Icons.tune_rounded),
                onPressed: () => _openFilters(state.filters),
              ),
              if (state.filters.isActive)
                PositionedDirectional(
                  top: 10,
                  end: 10,
                  child: IgnorePointer(
                    child: Container(
                      width: 10,
                      height: 10,
                      decoration: BoxDecoration(
                        color: context.colors.primary,
                        shape: BoxShape.circle,
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
      body: SafeArea(
        child: MaxContentWidth(
          child: request != null
              ? _Results(request: request)
              : state.text.trim().isEmpty
              ? _EmptyQueryView(onPick: _submit)
              : _SuggestionsView(state: state, onPick: _submit),
        ),
      ),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.title, {this.action});

  final String title;
  final Widget? action;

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
            child: Text(title, style: context.text.titleSmall),
          ),
        ),
        ?action,
      ],
    ),
  );
}

class _EmptyQueryView extends ConsumerWidget {
  const _EmptyQueryView({required this.onPick});

  final ValueChanged<String> onPick;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final history = ref.watch(searchHistoryProvider).value ?? const [];
    final trending = ref.watch(trendingSearchesProvider).value;
    final suggested = ref.watch(
      pagedUsersProvider(DiscoverEndpoints.suggestedUsers),
    );

    Future<void> guard(Future<void> Function() action) async {
      try {
        await action();
      } on AppFailure catch (failure) {
        if (context.mounted) NovaSnack.failure(context, failure);
      }
    }

    return ListView(
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      children: [
        if (history.isNotEmpty) ...[
          _SectionTitle(
            l10n.searchRecent,
            action: TextButton(
              onPressed: () =>
                  guard(ref.read(searchHistoryProvider.notifier).clear),
              child: Text(l10n.searchClearHistory),
            ),
          ),
          for (final entry in history)
            ListTile(
              key: ValueKey('history-${entry.id}'),
              minTileHeight: 48,
              leading: const Icon(Icons.history_rounded),
              title: Text(entry.query),
              onTap: () => onPick(entry.query),
              trailing: IconButton(
                tooltip: l10n.searchRemoveHistory(entry.query),
                icon: const Icon(Icons.close_rounded),
                onPressed: () => guard(
                  () =>
                      ref.read(searchHistoryProvider.notifier).remove(entry.id),
                ),
              ),
            ),
        ],
        if (trending != null &&
            (trending.queries.isNotEmpty || trending.hashtags.isNotEmpty)) ...[
          _SectionTitle(l10n.searchTrending),
          Padding(
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: NovaSpacing.lg,
            ),
            child: Wrap(
              spacing: NovaSpacing.sm,
              runSpacing: NovaSpacing.xs,
              children: [
                for (final q in trending.queries)
                  NovaChip(
                    label: q.query,
                    icon: Icons.trending_up_rounded,
                    onSelected: (_) => onPick(q.query),
                  ),
                for (final h in trending.hashtags)
                  NovaChip(
                    label: '#${h.tag}',
                    onSelected: (_) => context.push(AppRoutes.hashtag(h.tag)),
                  ),
              ],
            ),
          ),
        ],
        if (suggested.items.isNotEmpty) ...[
          _SectionTitle(l10n.discoverSuggestedUsers),
          for (final user in suggested.items.take(5))
            UserTile(
              user: user,
              trailing: FollowButton(user: user),
            ),
        ],
        if (history.isEmpty && trending == null && suggested.items.isEmpty)
          EmptyState(
            icon: Icons.search_rounded,
            title: l10n.searchEmptyTitle,
            message: l10n.searchEmptyBody,
          ),
      ],
    );
  }
}

class _SuggestionsView extends StatelessWidget {
  const _SuggestionsView({required this.state, required this.onPick});

  final SearchState state;
  final ValueChanged<String> onPick;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final suggestions = state.suggestions;
    return ListView(
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      children: [
        ListTile(
          minTileHeight: 48,
          leading: const Icon(Icons.search_rounded),
          title: Text(l10n.searchFor(state.text.trim())),
          onTap: () => onPick(state.text),
        ),
        if (suggestions != null) ...[
          for (final q in suggestions.queries)
            ListTile(
              minTileHeight: 48,
              leading: const Icon(Icons.north_west_rounded),
              title: Text(q),
              onTap: () => onPick(q),
            ),
          for (final h in suggestions.hashtags)
            ListTile(
              minTileHeight: 48,
              leading: const Icon(Icons.tag_rounded),
              title: Text('#${h.tag}'),
              onTap: () => context.push(AppRoutes.hashtag(h.tag)),
            ),
          for (final user in suggestions.users) UserTile(user: user),
        ],
      ],
    );
  }
}

class _Results extends ConsumerWidget {
  const _Results({required this.request});

  final SearchRequest request;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controller = ref.read(searchControllerProvider.notifier);
    return Column(
      children: [
        SizedBox(
          height: 56,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: NovaSpacing.lg,
            ),
            itemCount: SearchType.values.length,
            separatorBuilder: (_, _) => const SizedBox(width: NovaSpacing.sm),
            itemBuilder: (context, i) {
              final type = SearchType.values[i];
              return Center(
                child: NovaChip(
                  key: ValueKey('search-tab-${type.name}'),
                  label: _typeLabel(context, type),
                  selected: request.type == type,
                  onSelected: (_) => controller.selectType(type),
                ),
              );
            },
          ),
        ),
        Expanded(
          child: request.type == SearchType.all
              ? _AllResults(request: request)
              : _TypedResults(request: request),
        ),
      ],
    );
  }
}

/// Offers to drop the filters when they might be what hides results.
Widget _noResults(BuildContext context, WidgetRef ref) {
  final filtered = ref.watch(
    searchControllerProvider.select((s) => s.filters.isActive),
  );
  return EmptyState(
    icon: Icons.search_off_rounded,
    title: context.l10n.searchNoResultsTitle,
    message: context.l10n.searchNoResultsBody,
    actionLabel: filtered ? context.l10n.emptyResetFilters : null,
    onAction: filtered
        ? () => ref
              .read(searchControllerProvider.notifier)
              .applyFilters(const SearchFilters())
        : null,
  );
}

class _AllResults extends ConsumerWidget {
  const _AllResults({required this.request});

  final SearchRequest request;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final controller = ref.read(searchControllerProvider.notifier);
    return AsyncValueView<SearchOverview>(
      value: ref.watch(searchOverviewProvider(request)),
      onRetry: () => ref.invalidate(searchOverviewProvider(request)),
      data: (data) {
        if (data.isEmpty) return _noResults(context, ref);
        Widget header(String title, SearchType type) => _SectionTitle(
          title,
          action: TextButton(
            onPressed: () => controller.selectType(type),
            child: Text(l10n.seeAll),
          ),
        );
        return RefreshIndicator(
          onRefresh: () async =>
              ref.refresh(searchOverviewProvider(request).future),
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            children: [
              if (data.users.isNotEmpty) ...[
                header(l10n.searchTabUsers, SearchType.users),
                for (final u in data.users.take(3))
                  UserTile(
                    user: u,
                    trailing: FollowButton(user: u),
                  ),
              ],
              if (data.videos.isNotEmpty) ...[
                header(l10n.searchTabVideos, SearchType.videos),
                _VideosStrip(videos: data.videos),
              ],
              if (data.hashtags.isNotEmpty) ...[
                header(l10n.searchTabHashtags, SearchType.hashtags),
                for (final h in data.hashtags.take(3)) _HashtagTile(tag: h),
              ],
              if (data.categories.isNotEmpty) ...[
                header(l10n.searchTabCategories, SearchType.categories),
                for (final c in data.categories.take(3))
                  _CategoryTile(category: c),
              ],
              if (data.projects.isNotEmpty) ...[
                header(l10n.searchTabProjects, SearchType.projects),
                for (final p in data.projects.take(3)) ProjectTile(project: p),
              ],
            ],
          ),
        );
      },
    );
  }
}

class _VideosStrip extends StatelessWidget {
  const _VideosStrip({required this.videos});

  final List<VideoView> videos;

  @override
  Widget build(BuildContext context) => SizedBox(
    height: 200,
    child: ListView.separated(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsetsDirectional.symmetric(
        horizontal: NovaSpacing.lg,
      ),
      itemCount: videos.length,
      separatorBuilder: (_, _) => const SizedBox(width: NovaSpacing.sm),
      itemBuilder: (context, i) => SizedBox(
        width: 150,
        child: VideoThumbnailCard(
          thumbnailUrl: videos[i].playback.thumbnailUrl,
          duration: videos[i].duration,
          viewCount: videos[i].stats.views,
          caption: videos[i].caption,
          onTap: () => context.push(AppRoutes.video(videos[i].id)),
        ),
      ),
    ),
  );
}

class _HashtagTile extends StatelessWidget {
  const _HashtagTile({required this.tag});

  final HashtagView tag;

  @override
  Widget build(BuildContext context) => ListTile(
    minTileHeight: 56,
    leading: const CircleAvatar(child: Icon(Icons.tag_rounded)),
    title: Text('#${tag.tag}'),
    subtitle: Text(context.l10n.hashtagVideoCount(tag.videosCount)),
    onTap: () => context.push(AppRoutes.hashtag(tag.tag)),
  );
}

class _CategoryTile extends StatelessWidget {
  const _CategoryTile({required this.category});

  final CategoryView category;

  @override
  Widget build(BuildContext context) => ListTile(
    minTileHeight: 56,
    leading: const CircleAvatar(child: Icon(Icons.category_outlined)),
    title: Text(category.name),
    onTap: () => context.push(AppRoutes.category(category.slug)),
  );
}

class _TypedResults extends ConsumerWidget {
  const _TypedResults({required this.request});

  final SearchRequest request;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(searchResultsProvider(request));
    final notifier = ref.read(searchResultsProvider(request).notifier);
    if (request.type == SearchType.videos) {
      return PagedVideoGrid(
        state: PagedState<VideoView>(
          items: state.items.whereType<VideoView>().toList(),
          nextCursor: state.nextCursor,
          phase: state.phase,
          hasLoaded: state.hasLoaded,
          hasReachedEnd: state.hasReachedEnd,
          error: state.error,
        ),
        onRefresh: notifier.refresh,
        onLoadMore: notifier.loadMore,
        onRetry: notifier.retry,
        empty: _noResults(context, ref),
      );
    }
    return PagedListView<Object>(
      state: state,
      onRefresh: notifier.refresh,
      onLoadMore: notifier.loadMore,
      onRetry: notifier.retry,
      skeleton: const NovaSkeletonList(),
      empty: _noResults(context, ref),
      itemBuilder: (context, item, _) => switch (item) {
        final UserSummary u => UserTile(
          user: u,
          trailing: FollowButton(user: u),
        ),
        final HashtagView h => _HashtagTile(tag: h),
        final CategoryView c => _CategoryTile(category: c),
        final ProjectView p => ProjectTile(project: p),
        _ => const SizedBox.shrink(),
      },
    );
  }
}

class _FiltersSheet extends ConsumerStatefulWidget {
  const _FiltersSheet({required this.initial});

  final SearchFilters initial;

  @override
  ConsumerState<_FiltersSheet> createState() => _FiltersSheetState();
}

class _FiltersSheetState extends ConsumerState<_FiltersSheet> {
  late SearchFilters _filters = widget.initial;
  late final _skill = TextEditingController(text: widget.initial.skill);

  @override
  void dispose() {
    _skill.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final categories = ref.watch(categoriesProvider).value ?? const [];
    final sortLabels = {
      SearchSort.relevance: l10n.searchSortRelevance,
      SearchSort.recent: l10n.searchSortRecent,
      SearchSort.popular: l10n.searchSortPopular,
    };
    return SingleChildScrollView(
      padding: EdgeInsetsDirectional.fromSTEB(
        NovaSpacing.lg,
        NovaSpacing.sm,
        NovaSpacing.lg,
        NovaSpacing.lg + MediaQuery.viewInsetsOf(context).bottom,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(l10n.searchFilters, style: context.text.titleMedium),
          const SizedBox(height: NovaSpacing.md),
          Text(l10n.searchSortBy, style: context.text.labelLarge),
          const SizedBox(height: NovaSpacing.xs),
          Wrap(
            spacing: NovaSpacing.sm,
            children: [
              for (final entry in sortLabels.entries)
                NovaChip(
                  label: entry.value,
                  selected: _filters.sort == entry.key,
                  onSelected: (_) => setState(
                    () => _filters = _filters.copyWith(sort: entry.key),
                  ),
                ),
            ],
          ),
          if (categories.isNotEmpty) ...[
            const SizedBox(height: NovaSpacing.md),
            Text(l10n.searchCategory, style: context.text.labelLarge),
            const SizedBox(height: NovaSpacing.xs),
            Wrap(
              spacing: NovaSpacing.sm,
              runSpacing: NovaSpacing.xs,
              children: [
                for (final c in categories)
                  NovaChip(
                    label: c.name,
                    selected: _filters.categoryId == c.id,
                    onSelected: (on) => setState(
                      () => _filters = on
                          ? _filters.copyWith(categoryId: c.id)
                          : _filters.copyWith(clearCategory: true),
                    ),
                  ),
              ],
            ),
          ],
          const SizedBox(height: NovaSpacing.md),
          NovaTextField(
            label: l10n.searchSkill,
            controller: _skill,
            onChanged: (v) => _filters = v.trim().isEmpty
                ? _filters.copyWith(clearSkill: true)
                : _filters.copyWith(skill: v.trim()),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(l10n.searchVerifiedOnly),
            value: _filters.verifiedOnly,
            onChanged: (v) =>
                setState(() => _filters = _filters.copyWith(verifiedOnly: v)),
          ),
          const SizedBox(height: NovaSpacing.sm),
          Row(
            children: [
              Expanded(
                child: NovaButton(
                  label: l10n.searchResetFilters,
                  variant: NovaButtonVariant.secondary,
                  onPressed: () =>
                      Navigator.of(context).pop(const SearchFilters()),
                ),
              ),
              const SizedBox(width: NovaSpacing.md),
              Expanded(
                child: NovaButton(
                  label: l10n.searchApplyFilters,
                  onPressed: () => Navigator.of(context).pop(_filters),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
