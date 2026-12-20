import 'package:flutter/material.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/failure_messages.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Sliver rendering a [PagedState] as a list: skeleton rows, blocking error,
/// empty placeholder, items and a footer (spinner or inline retry).
class PagedListSliver<T> extends StatelessWidget {
  /// Creates the sliver.
  const PagedListSliver({
    required this.state,
    required this.itemBuilder,
    required this.onRetry,
    required this.empty,
    super.key,
  });

  /// Paging state.
  final PagedState<T> state;

  /// Row builder.
  final Widget Function(BuildContext context, T item) itemBuilder;

  /// Retry after a failure.
  final VoidCallback onRetry;

  /// Shown when loaded but empty.
  final Widget empty;

  @override
  Widget build(BuildContext context) {
    if (state.isLoadingFirst || (!state.hasLoaded && state.error == null)) {
      return SliverToBoxAdapter(
        child: Column(
          children: List.generate(4, (_) => const NovaSkeletonListTile()),
        ),
      );
    }
    if (state.hasBlockingError) {
      return SliverFillRemaining(
        hasScrollBody: false,
        child: ErrorState(failure: state.error!, onRetry: onRetry),
      );
    }
    if (state.isEmpty) {
      return SliverFillRemaining(hasScrollBody: false, child: empty);
    }
    return SliverMainAxisGroup(
      slivers: [
        SliverList.builder(
          itemCount: state.items.length,
          itemBuilder: (context, i) => itemBuilder(context, state.items[i]),
        ),
        if (state.isLoadingMore)
          const SliverToBoxAdapter(
            child: Padding(
              padding: EdgeInsets.all(NovaSpacing.lg),
              child: Center(
                child: SizedBox.square(
                  dimension: 24,
                  child: CircularProgressIndicator(strokeWidth: 2.5),
                ),
              ),
            ),
          ),
        if (state.hasInlineError)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.all(NovaSpacing.lg),
              child: Column(
                children: [
                  Text(
                    state.error!.localizedMessage(context.l10n),
                    textAlign: TextAlign.center,
                    style: context.text.bodyMedium,
                  ),
                  const SizedBox(height: NovaSpacing.sm),
                  NovaButton(
                    label: context.l10n.commonRetry,
                    onPressed: onRetry,
                    variant: NovaButtonVariant.secondary,
                    size: NovaButtonSize.small,
                    expand: false,
                  ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}
