import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/shared/models/project_models.dart';

/// A project row: cover, name, description excerpt, skills.
class ProjectTile extends StatelessWidget {
  /// Creates the tile.
  const ProjectTile({required this.project, super.key, this.onTap});

  /// The project.
  final ProjectView project;

  /// Overrides "open the project".
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsetsDirectional.symmetric(
      horizontal: NovaSpacing.lg,
      vertical: NovaSpacing.xs,
    ),
    child: NovaCard(
      onTap: onTap ?? () => context.push(AppRoutes.project(project.id)),
      semanticLabel: project.name,
      padding: const EdgeInsets.all(NovaSpacing.md),
      child: Row(
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(NovaRadii.md),
            child: SizedBox.square(
              dimension: 72,
              child: project.coverUrl == null
                  ? ColoredBox(
                      color: context.colors.surfaceContainerHighest,
                      child: Icon(
                        Icons.work_outline_rounded,
                        color: context.colors.onSurfaceVariant,
                      ),
                    )
                  : NovaNetworkImage(url: project.coverUrl!),
            ),
          ),
          const SizedBox(width: NovaSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  project.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: context.text.titleSmall,
                ),
                if ((project.description ?? '').isNotEmpty)
                  Text(
                    project.description!,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: context.text.bodySmall?.copyWith(
                      color: context.colors.onSurfaceVariant,
                    ),
                  ),
                if (project.skills.isNotEmpty)
                  Padding(
                    padding: const EdgeInsetsDirectional.only(
                      top: NovaSpacing.xs,
                    ),
                    child: Text(
                      project.skills.take(3).join(' · '),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: context.text.labelSmall?.copyWith(
                        color: context.colors.primary,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    ),
  );
}
