import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/number_format.dart';
import 'package:nova_app/features/analytics/data/analytics_repository.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';

/// Creator analytics: range selector, totals, views chart, per-video list.
class AnalyticsScreen extends ConsumerWidget {
  /// Creates the screen.
  const AnalyticsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final range = ref.watch(analyticsRangeProvider);
    final overview = ref.watch(analyticsOverviewProvider);
    final videos = ref.watch(analyticsVideosProvider);
    final sort = ref.watch(analyticsSortProvider);
    final locale = l10n.localeName;
    return Scaffold(
      appBar: AppBar(title: Text(l10n.analyticsTitle)),
      body: SafeArea(
        child: MaxContentWidth(
          child: RefreshIndicator(
            onRefresh: () async {
              ref
                ..invalidate(analyticsOverviewProvider)
                ..invalidate(analyticsVideosProvider);
              await ref.read(analyticsOverviewProvider.future);
            },
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: NovaSpacing.page.add(
                const EdgeInsets.symmetric(vertical: NovaSpacing.lg),
              ),
              children: [
                Wrap(
                  spacing: NovaSpacing.sm,
                  children: [
                    for (final r in const ['7d', '28d', '90d'])
                      NovaChip(
                        label: switch (r) {
                          '7d' => l10n.analyticsRange7,
                          '28d' => l10n.analyticsRange28,
                          _ => l10n.analyticsRange90,
                        },
                        selected: range == r,
                        onSelected: (_) =>
                            ref.read(analyticsRangeProvider.notifier).state = r,
                      ),
                  ],
                ),
                const SizedBox(height: NovaSpacing.lg),
                AsyncValueView<AnalyticsOverview>(
                  value: overview,
                  skeleton: const NovaStatsSkeleton(),
                  onRetry: () => ref.invalidate(analyticsOverviewProvider),
                  data: (o) => Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Wrap(
                        spacing: NovaSpacing.md,
                        runSpacing: NovaSpacing.md,
                        children: [
                          for (final (label, value) in [
                            (l10n.analyticsViews, o.totals.views),
                            (l10n.analyticsLikes, o.totals.likes),
                            (l10n.analyticsComments, o.totals.comments),
                            (l10n.analyticsShares, o.totals.shares),
                            (l10n.analyticsSaves, o.totals.saves),
                            (l10n.analyticsFollowers, o.totals.followersGained),
                          ])
                            _StatCard(
                              label: label,
                              value: formatCompactCount(value, locale: locale),
                            ),
                        ],
                      ),
                      const SizedBox(height: NovaSpacing.lg),
                      Text(
                        l10n.analyticsViewsOverTime,
                        style: context.text.titleSmall,
                      ),
                      const SizedBox(height: NovaSpacing.sm),
                      Semantics(
                        label: l10n.analyticsChartSemantics(
                          o.series.length,
                          o.totals.views,
                        ),
                        child: SizedBox(
                          height: 160,
                          width: double.infinity,
                          child: o.series.isEmpty
                              ? Center(child: Text(l10n.analyticsNoData))
                              : CustomPaint(
                                  painter: SeriesChartPainter(
                                    values: [
                                      for (final p in o.series)
                                        p.views.toDouble(),
                                    ],
                                    lineColor: context.colors.primary,
                                    gridColor: context.colors.outlineVariant,
                                    rtl:
                                        Directionality.of(context) ==
                                        TextDirection.rtl,
                                  ),
                                ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: NovaSpacing.xl),
                Text(l10n.analyticsPerVideo, style: context.text.titleMedium),
                Wrap(
                  spacing: NovaSpacing.sm,
                  children: [
                    for (final s in const ['views', 'likes', 'recent'])
                      NovaChip(
                        label: switch (s) {
                          'views' => l10n.analyticsViews,
                          'likes' => l10n.analyticsLikes,
                          _ => l10n.searchSortRecent,
                        },
                        selected: sort == s,
                        onSelected: (_) =>
                            ref.read(analyticsSortProvider.notifier).state = s,
                      ),
                  ],
                ),
                AsyncValueView<List<VideoAnalytics>>(
                  value: videos,
                  skeleton: const NovaMediaRowsSkeleton(
                    rows: 3,
                    padding: EdgeInsets.zero,
                  ),
                  onRetry: () => ref.invalidate(analyticsVideosProvider),
                  data: (items) => items.isEmpty
                      ? EmptyState(
                          icon: Icons.video_library_outlined,
                          title: l10n.analyticsNoData,
                          actionLabel: l10n.emptyCreateVideo,
                          onAction: () => context.push(AppRoutes.create),
                        )
                      : Column(
                          children: [
                            for (final v in items)
                              ListTile(
                                contentPadding: EdgeInsets.zero,
                                leading: SizedBox(
                                  width: 48,
                                  height: 64,
                                  child: ClipRRect(
                                    borderRadius: NovaRadii.mdAll,
                                    child: NovaNetworkImage(
                                      url: v.thumbnailUrl ?? '',
                                    ),
                                  ),
                                ),
                                title: Text(
                                  v.title.isEmpty ? v.id : v.title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                ),
                                subtitle: Text(
                                  '${l10n.analyticsViews} ${formatCompactCount(v.views, locale: locale)} · '
                                  '${l10n.analyticsLikes} ${formatCompactCount(v.likes, locale: locale)} · '
                                  '${l10n.analyticsComments} ${formatCompactCount(v.comments, locale: locale)}',
                                ),
                                onTap: () =>
                                    context.push(AppRoutes.video(v.id)),
                              ),
                          ],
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

class _StatCard extends StatelessWidget {
  const _StatCard({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => ConstrainedBox(
    // Grows with large text instead of breaking "123M" across lines.
    constraints: const BoxConstraints(minWidth: 104),
    child: IntrinsicWidth(
      child: NovaCard(
        semanticLabel: '$label $value',
        padding: const EdgeInsets.all(NovaSpacing.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(value, style: context.text.titleLarge),
            Text(label, style: context.text.bodySmall, maxLines: 1),
          ],
        ),
      ),
    ),
  );
}

/// Draws a filled line chart of [values]; mirrors horizontally in RTL.
class SeriesChartPainter extends CustomPainter {
  /// Creates the painter.
  SeriesChartPainter({
    required this.values,
    required this.lineColor,
    required this.gridColor,
    this.rtl = false,
  });

  /// Y values, oldest first.
  final List<double> values;

  /// Line colour.
  final Color lineColor;

  /// Grid colour.
  final Color gridColor;

  /// Whether time flows right-to-left.
  final bool rtl;

  @override
  void paint(Canvas canvas, Size size) {
    final grid = Paint()
      ..color = gridColor
      ..strokeWidth = 1;
    for (var i = 0; i <= 3; i++) {
      final y = size.height * i / 3;
      canvas.drawLine(Offset(0, y), Offset(size.width, y), grid);
    }
    if (values.isEmpty) return;
    final maxV = math.max(values.reduce(math.max), 1);
    double x(int i) {
      final t = values.length == 1 ? 0.5 : i / (values.length - 1);
      return size.width * (rtl ? 1 - t : t);
    }

    double y(int i) => size.height - (values[i] / maxV) * (size.height - 4) - 2;
    final line = Path()..moveTo(x(0), y(0));
    for (var i = 1; i < values.length; i++) {
      line.lineTo(x(i), y(i));
    }
    final fill = Path.from(line)
      ..lineTo(x(values.length - 1), size.height)
      ..lineTo(x(0), size.height)
      ..close();
    canvas
      ..drawPath(fill, Paint()..color = lineColor.withValues(alpha: 0.15))
      ..drawPath(
        line,
        Paint()
          ..color = lineColor
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..strokeJoin = StrokeJoin.round,
      );
  }

  @override
  bool shouldRepaint(SeriesChartPainter old) =>
      old.values != values ||
      old.lineColor != lineColor ||
      old.gridColor != gridColor ||
      old.rtl != rtl;
}
