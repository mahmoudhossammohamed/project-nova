import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/external_link.dart';
import 'package:nova_app/core/utils/number_format.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/chat/presentation/share/share_to_chat_sheet.dart';
import 'package:nova_app/features/projects/data/projects_repository.dart';
import 'package:nova_app/features/projects/presentation/projects_providers.dart';
import 'package:nova_app/shared/models/project_models.dart';
import 'package:nova_app/shared/share/share_flow.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';
import 'package:nova_app/shared/widgets/report_sheet.dart';
import 'package:nova_app/shared/widgets/user_tile.dart';

/// Project detail: gallery, description, skills, link, related videos.
class ProjectDetailScreen extends ConsumerWidget {
  /// Creates the screen.
  const ProjectDetailScreen({required this.projectId, super.key});

  /// Project id.
  final String projectId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final project = ref.watch(projectDetailProvider(projectId));
    final data = project.value;
    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.projectTitle),
        actions: [if (data != null) _Menu(project: data)],
      ),
      body: SafeArea(
        child: MaxContentWidth(
          child: AsyncValueView<ProjectView>(
            value: project,
            onRetry: () => ref.invalidate(projectDetailProvider(projectId)),
            skeleton: const NovaDetailSkeleton(),
            errorBuilder: (failure) => failure is NotFoundFailure
                ? EmptyState(
                    icon: Icons.work_off_outlined,
                    title: l10n.projectNotFoundTitle,
                    message: l10n.projectNotFoundBody,
                    actionLabel: l10n.goHome,
                    onAction: () => context.go(AppRoutes.home),
                  )
                : null,
            data: (p) => RefreshIndicator(
              onRefresh: () async =>
                  ref.refresh(projectDetailProvider(projectId).future),
              child: _Body(project: p),
            ),
          ),
        ),
      ),
    );
  }
}

enum _Action { edit, share, report, delete }

class _Menu extends ConsumerWidget {
  const _Menu({required this.project});

  final ProjectView project;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final owner = project.viewer.isOwner;
    Future<void> onSelected(_Action action) async {
      try {
        switch (action) {
          case _Action.edit:
            await context.push(AppRoutes.projectEdit(project.id));
            ref.invalidate(projectDetailProvider(project.id));
          case _Action.share:
            await showShareFlow(context, ref, entity: ShareProject(project.id));
          case _Action.report:
            final sent = await showReportSheet(
              context,
              title: l10n.projectReportTitle,
              onSubmit: (reason, details) async {
                try {
                  await ref
                      .read(projectsRepositoryProvider)
                      .report(
                        project.id,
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
          case _Action.delete:
            final ok = await showNovaConfirmDialog(
              context: context,
              title: l10n.projectDeleteTitle,
              message: l10n.projectDeleteBody,
              confirmLabel: l10n.commonDelete,
              destructive: true,
            );
            if (!ok) return;
            await ref.read(projectsRepositoryProvider).delete(project.id);
            if (context.mounted) {
              NovaSnack.success(context, l10n.projectDeleted);
              context.pop();
            }
        }
      } on AppFailure catch (failure) {
        if (context.mounted) NovaSnack.failure(context, failure);
      }
    }

    return PopupMenuButton<_Action>(
      tooltip: l10n.profileMore,
      onSelected: onSelected,
      itemBuilder: (_) => [
        if (owner)
          PopupMenuItem(value: _Action.edit, child: Text(l10n.commonEdit)),
        PopupMenuItem(value: _Action.share, child: Text(l10n.profileShare)),
        if (!owner)
          PopupMenuItem(value: _Action.report, child: Text(l10n.profileReport)),
        if (owner)
          PopupMenuItem(value: _Action.delete, child: Text(l10n.commonDelete)),
      ],
    );
  }
}

class _Body extends ConsumerWidget {
  const _Body({required this.project});

  final ProjectView project;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final me = ref.watch(currentUserProvider);
    final completed = project.completedAt;
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      children: [
        if (project.images.isNotEmpty) _Gallery(images: project.images),
        Padding(
          padding: const EdgeInsets.all(NovaSpacing.lg),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Semantics(
                header: true,
                child: Text(project.name, style: context.text.headlineSmall),
              ),
              const SizedBox(height: NovaSpacing.sm),
              Row(
                children: [
                  if (me != null)
                    _LikeButton(project: project)
                  else
                    Text(
                      l10n.projectLikes(project.likesCount),
                      style: context.text.labelLarge,
                    ),
                  const SizedBox(width: NovaSpacing.md),
                  if (completed != null)
                    Flexible(
                      child: Text(
                        l10n.projectCompletedOn(
                          MaterialLocalizations.of(context)
                              .formatMediumDate(completed.toLocal()),
                        ),
                        style: context.text.bodySmall?.copyWith(
                          color: context.colors.onSurfaceVariant,
                        ),
                      ),
                    ),
                ],
              ),
              if ((project.description ?? '').isNotEmpty) ...[
                const SizedBox(height: NovaSpacing.md),
                Text(project.description!, style: context.text.bodyMedium),
              ],
              if (project.skills.isNotEmpty) ...[
                const SizedBox(height: NovaSpacing.lg),
                Text(l10n.profileSkills, style: context.text.titleSmall),
                const SizedBox(height: NovaSpacing.xs),
                Wrap(
                  spacing: NovaSpacing.sm,
                  runSpacing: NovaSpacing.xs,
                  children: [for (final s in project.skills) NovaTag(label: s)],
                ),
              ],
              if ((project.externalUrl ?? '').isNotEmpty) ...[
                const SizedBox(height: NovaSpacing.lg),
                NovaButton(
                  label: l10n.projectOpenLink,
                  icon: Icons.open_in_new_rounded,
                  variant: NovaButtonVariant.secondary,
                  onPressed: () =>
                      openExternalUrl(context, project.externalUrl!),
                ),
              ],
              const SizedBox(height: NovaSpacing.sm),
            ],
          ),
        ),
        UserTile(user: project.owner),
        if (project.videos.isNotEmpty) ...[
          Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(
              NovaSpacing.lg,
              NovaSpacing.lg,
              NovaSpacing.lg,
              NovaSpacing.sm,
            ),
            child: Text(
              l10n.projectRelatedVideos,
              style: context.text.titleMedium,
            ),
          ),
          SizedBox(
            height: 200,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsetsDirectional.symmetric(
                horizontal: NovaSpacing.lg,
              ),
              itemCount: project.videos.length,
              separatorBuilder: (_, _) => const SizedBox(width: NovaSpacing.sm),
              itemBuilder: (context, i) {
                final v = project.videos[i];
                return SizedBox(
                  width: 150,
                  child: VideoThumbnailCard(
                    thumbnailUrl: v.playback.thumbnailUrl,
                    duration: v.duration,
                    viewCount: v.stats.views,
                    caption: v.caption,
                    onTap: () => context.push(AppRoutes.video(v.id)),
                  ),
                );
              },
            ),
          ),
        ],
        const SizedBox(height: NovaSpacing.xxl),
      ],
    );
  }
}

class _LikeButton extends ConsumerWidget {
  const _LikeButton({required this.project});

  final ProjectView project;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final liked = project.viewer.liked;
    return TextButton.icon(
      style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
      icon: Icon(
        liked ? Icons.favorite_rounded : Icons.favorite_border_rounded,
        color: liked ? context.colors.error : null,
      ),
      label: Text(
        formatCompactCount(project.likesCount, locale: l10n.localeName),
      ),
      onPressed: () async {
        unawaited(HapticFeedback.lightImpact());
        try {
          await ref
              .read(projectDetailProvider(project.id).notifier)
              .toggleLike();
        } on AppFailure catch (failure) {
          if (context.mounted) NovaSnack.failure(context, failure);
        }
      },
    ).semanticsWrap(
      liked ? l10n.projectUnlike : l10n.projectLike,
      selected: liked,
    );
  }
}

extension on Widget {
  Widget semanticsWrap(String label, {required bool selected}) => Semantics(
    label: label,
    button: true,
    toggled: selected,
    excludeSemantics: true,
    child: this,
  );
}

class _Gallery extends StatefulWidget {
  const _Gallery({required this.images});

  final List<ProjectImage> images;

  @override
  State<_Gallery> createState() => _GalleryState();
}

class _GalleryState extends State<_Gallery> {
  int _page = 0;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Column(
      children: [
        AspectRatio(
          aspectRatio: 16 / 10,
          child: PageView.builder(
            itemCount: widget.images.length,
            onPageChanged: (i) => setState(() => _page = i),
            itemBuilder: (context, i) => Semantics(
              image: true,
              label:
                  widget.images[i].caption ??
                  l10n.projectImageSemantics(i + 1, widget.images.length),
              child: NovaNetworkImage(url: widget.images[i].url),
            ),
          ),
        ),
        if (widget.images.length > 1)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: NovaSpacing.sm),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                for (var i = 0; i < widget.images.length; i++)
                  Container(
                    width: 8,
                    height: 8,
                    margin: const EdgeInsets.symmetric(horizontal: 3),
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: i == _page
                          ? context.colors.primary
                          : context.colors.outlineVariant,
                    ),
                  ),
              ],
            ),
          ),
      ],
    );
  }
}
