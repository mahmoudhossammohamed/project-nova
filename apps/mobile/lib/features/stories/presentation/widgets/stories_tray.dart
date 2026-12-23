import 'package:flutter/semantics.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/stories/stories_providers.dart';

/// Horizontal row of story rings (own "add" tile first). Renders nothing
/// when stories are disabled by the feature flag, while loading or on error,
/// so it can be dropped at the top of any screen (the Inbox and the Home feed
/// use it).
class StoriesTray extends ConsumerWidget {
  /// Creates the tray.
  const StoriesTray({super.key});

  /// Height of the row.
  static const double height = 104;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!ref.watch(storiesEnabledProvider)) return const SizedBox.shrink();
    final groups = ref.watch(storiesFeedProvider).value;
    if (groups == null) return const SizedBox.shrink();
    final me = ref.watch(currentUserProvider);
    final hasOwn = groups.any((g) => g.user.id == me?.id);
    return SizedBox(
      height: height,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsetsDirectional.symmetric(
          horizontal: NovaSpacing.md,
          vertical: NovaSpacing.sm,
        ),
        children: [
          if (!hasOwn)
            _Ring(
              name: context.l10n.storyYourStory,
              imageUrl: me?.profile.avatarUrl,
              showAdd: true,
              onTap: () => context.push(AppRoutes.storyCreate),
            ),
          for (final g in groups)
            _Ring(
              name: g.user.id == me?.id
                  ? context.l10n.storyYourStory
                  : g.user.displayName,
              imageUrl: g.user.avatarUrl,
              unseen: g.hasUnseen,
              onTap: () => context.push(AppRoutes.storyViewer(g.user.id)),
              onAdd: g.user.id == me?.id
                  ? () => context.push(AppRoutes.storyCreate)
                  : null,
            ),
        ],
      ),
    );
  }
}

class _Ring extends StatelessWidget {
  const _Ring({
    required this.name,
    required this.onTap,
    this.imageUrl,
    this.unseen = false,
    this.showAdd = false,
    this.onAdd,
  });

  final String name;
  final String? imageUrl;
  final bool unseen;
  final bool showAdd;
  final VoidCallback onTap;
  final VoidCallback? onAdd;

  @override
  Widget build(BuildContext context) {
    final colors = context.colors;
    return Semantics(
      button: true,
      label: showAdd ? context.l10n.storyAdd : context.l10n.storyOpen(name),
      excludeSemantics: true,
      customSemanticsActions: onAdd == null
          ? null
          : {CustomSemanticsAction(label: context.l10n.storyAdd): onAdd!},
      child: InkWell(
        onTap: onTap,
        borderRadius: NovaRadii.mdAll,
        child: SizedBox(
          width: 72,
          child: Stack(
            fit: StackFit.expand,
            children: [
              MediaQuery.withClampedTextScaling(
                maxScaleFactor: NovaSizes.maxChromeTextScale,
                child: Column(
                  children: [
                    Stack(
                      clipBehavior: Clip.none,
                      children: [
                        Container(
                          padding: const EdgeInsets.all(2),
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            border: Border.all(
                              color: unseen
                                  ? colors.primary
                                  : colors.outlineVariant,
                              width: 2.5,
                            ),
                          ),
                          child: NovaAvatar(
                            name: name,
                            imageUrl: imageUrl,
                            size: 52,
                          ),
                        ),
                        if (showAdd || onAdd != null)
                          PositionedDirectional(
                            end: -2,
                            bottom: -2,
                            child: CircleAvatar(
                              radius: 11,
                              backgroundColor: colors.primary,
                              child: Icon(
                                Icons.add,
                                size: 14,
                                color: colors.onPrimary,
                              ),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: NovaSpacing.xs),
                    Text(
                      name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: context.text.labelSmall,
                    ),
                  ],
                ),
              ),
              // The "+" is small, so its tap area takes the whole lower end
              // corner; any larger and it would cover "open my story".
              if (onAdd != null)
                PositionedDirectional(
                  end: 0,
                  bottom: 0,
                  width: 32,
                  height: 48,
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: onAdd,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
