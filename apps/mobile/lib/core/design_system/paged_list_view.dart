import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/nova_button.dart';
import 'package:nova_app/core/design_system/nova_skeleton.dart';
import 'package:nova_app/core/design_system/state_views.dart';
import 'package:nova_app/core/l10n/failure_messages.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Renders a [PagedState] with every phase handled consistently:
///
/// * first load → [skeleton] (default: [NovaSkeletonList])
/// * failure with nothing to show → [ErrorState] with retry
/// * loaded but empty → [empty]
/// * items → list with pull-to-refresh, a footer spinner while loading more,
///   an inline retry row when a follow-up page fails, and automatic
///   `onLoadMore` when the user scrolls within [loadMoreThreshold] dp of the
///   end.
///
/// Wire it to a `PagedNotifier`:
///
/// ```dart
/// PagedListView<UserSummary>(
///   state: ref.watch(followersProvider),
///   onRefresh: notifier.refresh,
///   onLoadMore: notifier.loadMore,
///   onRetry: notifier.retry,
///   empty: EmptyState(icon: Icons.group_outlined, title: l10n.noFollowers),
///   itemBuilder: (context, user, index) => UserTile(user: user),
/// )
/// ```
class PagedListView<T> extends StatelessWidget {
  /// Creates the list.
  const PagedListView({
    required this.state,
    required this.itemBuilder,
    required this.onRefresh,
    required this.onLoadMore,
    required this.onRetry,
    required this.empty,
    super.key,
    this.skeleton,
    this.padding,
    this.separatorBuilder,
    this.loadMoreThreshold = 320,
    this.controller,
  });

  /// State to render.
  final PagedState<T> state;

  /// Builds one row.
  final Widget Function(BuildContext context, T item, int index) itemBuilder;

  /// Pull-to-refresh handler (`notifier.refresh`).
  final Future<void> Function() onRefresh;

  /// Requests the next page (`notifier.loadMore`).
  final VoidCallback onLoadMore;

  /// Retries the last failed operation (`notifier.retry`).
  final VoidCallback onRetry;

  /// Shown when the list loaded successfully with no items.
  final Widget empty;

  /// First-load placeholder.
  final Widget? skeleton;

  /// Padding around the rows.
  final EdgeInsetsGeometry? padding;

  /// Optional divider between rows.
  final IndexedWidgetBuilder? separatorBuilder;

  /// Distance from the end (dp) at which [onLoadMore] fires.
  final double loadMoreThreshold;

  /// Optional scroll controller.
  final ScrollController? controller;

  bool _nearEnd(ScrollMetrics m) => m.extentAfter < loadMoreThreshold;

  @override
  Widget build(BuildContext context) {
    if (state.isLoadingFirst || (!state.hasLoaded && state.error == null)) {
      return skeleton ?? const NovaSkeletonList();
    }
    if (state.hasBlockingError) {
      return RefreshIndicator(
        onRefresh: onRefresh,
        child: ErrorState(failure: state.error!, onRetry: onRetry),
      );
    }
    if (state.isEmpty) {
      return RefreshIndicator(onRefresh: onRefresh, child: empty);
    }

    final showFooter =
        state.isLoadingMore || state.hasInlineError || state.canLoadMore;
    final itemCount = state.items.length + (showFooter ? 1 : 0);

    Widget row(BuildContext context, int index) {
      if (index >= state.items.length) {
        return _Footer(state: state, onRetry: onRetry);
      }
      return itemBuilder(context, state.items[index], index);
    }

    final list = separatorBuilder == null
        ? ListView.builder(
            controller: controller,
            physics: const AlwaysScrollableScrollPhysics(),
            padding: padding,
            itemCount: itemCount,
            itemBuilder: row,
          )
        : ListView.separated(
            controller: controller,
            physics: const AlwaysScrollableScrollPhysics(),
            padding: padding,
            itemCount: itemCount,
            itemBuilder: row,
            separatorBuilder: separatorBuilder!,
          );

    return RefreshIndicator(
      onRefresh: onRefresh,
      child: NotificationListener<ScrollMetricsNotification>(
        // Also fires when a short first page does not fill the viewport.
        onNotification: (n) {
          if (_nearEnd(n.metrics) && state.canLoadMore) onLoadMore();
          return false;
        },
        child: NotificationListener<ScrollNotification>(
          onNotification: (n) {
            if (n.depth == 0 && _nearEnd(n.metrics) && state.canLoadMore) {
              onLoadMore();
            }
            return false;
          },
          child: list,
        ),
      ),
    );
  }
}

class _Footer extends StatelessWidget {
  const _Footer({required this.state, required this.onRetry});

  final PagedState<dynamic> state;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    if (state.hasInlineError) {
      return Padding(
        padding: const EdgeInsets.all(NovaSpacing.lg),
        child: Column(
          children: [
            Text(
              state.error!.localizedMessage(l10n),
              textAlign: TextAlign.center,
              style: context.text.bodyMedium?.copyWith(
                color: context.colors.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: NovaSpacing.sm),
            NovaButton(
              label: l10n.commonRetry,
              onPressed: onRetry,
              variant: NovaButtonVariant.secondary,
              size: NovaButtonSize.small,
              expand: false,
            ),
          ],
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.all(NovaSpacing.xl),
      child: Center(
        child: Semantics(
          label: l10n.commonLoading,
          child: const SizedBox.square(
            dimension: 24,
            child: CircularProgressIndicator(strokeWidth: 2.5),
          ),
        ),
      ),
    );
  }
}
