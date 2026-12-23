import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// The five top-level destinations, in reading order (the centre one is the
/// Create action, which opens a full-screen route instead of a tab).
enum NovaDestination {
  /// Video feed.
  home(Icons.home_outlined, Icons.home_rounded),

  /// Search & discovery.
  discover(Icons.explore_outlined, Icons.explore_rounded),

  /// Create / upload (centre action).
  create(Icons.add_rounded, Icons.add_rounded),

  /// Messages & notifications.
  inbox(Icons.chat_bubble_outline_rounded, Icons.chat_bubble_rounded),

  /// Own profile.
  profile(Icons.person_outline_rounded, Icons.person_rounded);

  const NovaDestination(this.icon, this.selectedIcon);

  /// Icon when unselected.
  final IconData icon;

  /// Icon when selected.
  final IconData selectedIcon;

  /// Localised label.
  String label(AppLocalizations l10n) => switch (this) {
    NovaDestination.home => l10n.bottomBarHome,
    NovaDestination.discover => l10n.bottomBarDiscover,
    NovaDestination.create => l10n.bottomBarCreate,
    NovaDestination.inbox => l10n.bottomBarInbox,
    NovaDestination.profile => l10n.bottomBarProfile,
  };
}

/// Bottom navigation with a prominent centre **Create** action.
///
/// * Items are laid out in a `Row`, so Home is on the right in RTL.
/// * Every item is a ≥ 48 dp tap target with a spoken label, selected state
///   and (Inbox) an unread-count badge announced as "n unread".
/// * [selected] is `null` when no tab is active (never for Create).
///
/// The widget is purely presentational – the app shell wires it to the router.
class NovaBottomBar extends StatelessWidget {
  /// Creates the bar.
  const NovaBottomBar({
    required this.selected,
    required this.onDestinationSelected,
    super.key,
    this.inboxBadgeCount = 0,
  });

  /// Active tab.
  final NovaDestination? selected;

  /// Called for every tap, including [NovaDestination.create].
  final ValueChanged<NovaDestination> onDestinationSelected;

  /// Unread count shown on Inbox (`0` hides the badge, > 99 shows `99+`).
  final int inboxBadgeCount;

  @override
  Widget build(BuildContext context) {
    final scheme = context.colors;
    return MediaQuery.withClampedTextScaling(
      maxScaleFactor: NovaSizes.maxChromeTextScale,
      child: Material(
        color: scheme.surfaceContainer,
        shape: Border(top: BorderSide(color: scheme.outlineVariant)),
        child: SafeArea(
          top: false,
          child: Semantics(
            container: true,
            explicitChildNodes: true,
            label: context.l10n.bottomBarNavigationSemantics,
            child: Center(
              heightFactor: 1,
              child: ConstrainedBox(
                constraints: const BoxConstraints(
                  maxWidth: NovaSizes.maxContentWidth,
                  minHeight: NovaSizes.bottomBarHeight,
                ),
                child: Row(
                  children: [
                    for (final destination in NovaDestination.values)
                      Expanded(
                        child: destination == NovaDestination.create
                            ? _CreateItem(
                                label: destination.label(context.l10n),
                                onTap: () => onDestinationSelected(destination),
                              )
                            : _TabItem(
                                destination: destination,
                                selected: destination == selected,
                                badgeCount: destination == NovaDestination.inbox
                                    ? inboxBadgeCount
                                    : 0,
                                onTap: () => onDestinationSelected(destination),
                              ),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _TabItem extends StatelessWidget {
  const _TabItem({
    required this.destination,
    required this.selected,
    required this.badgeCount,
    required this.onTap,
  });

  final NovaDestination destination;
  final bool selected;
  final int badgeCount;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final scheme = context.colors;
    final label = destination.label(l10n);
    final color = selected ? scheme.primary : scheme.onSurfaceVariant;

    Widget icon = Icon(
      selected ? destination.selectedIcon : destination.icon,
      color: color,
      size: 26,
    );
    if (badgeCount > 0) {
      icon = Badge(
        label: Text(badgeCount > 99 ? '99+' : '$badgeCount'),
        child: icon,
      );
    }

    final semanticLabel = badgeCount > 0
        ? '$label, ${l10n.inboxBadgeSemantics(badgeCount)}'
        : label;

    return Semantics(
      button: true,
      selected: selected,
      label: semanticLabel,
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        onTap: onTap,
        child: SizedBox(
          height: NovaSizes.bottomBarHeight,
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              AnimatedContainer(
                duration: NovaMotion.normal,
                curve: NovaMotion.standard,
                padding: const EdgeInsets.symmetric(
                  horizontal: NovaSpacing.lg,
                  vertical: NovaSpacing.xs,
                ),
                decoration: BoxDecoration(
                  color: selected
                      ? scheme.primaryContainer
                      : Colors.transparent,
                  borderRadius: BorderRadius.circular(NovaRadii.full),
                ),
                child: icon,
              ),
              const SizedBox(height: NovaSpacing.xxs),
              Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: context.text.labelSmall?.copyWith(
                  color: color,
                  fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CreateItem extends StatelessWidget {
  const _CreateItem({required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: label,
    excludeSemantics: true,
    onTap: onTap,
    child: InkWell(
      onTap: onTap,
      customBorder: const StadiumBorder(),
      child: SizedBox(
        height: NovaSizes.bottomBarHeight,
        child: Center(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: context.nova.brandGradient,
              borderRadius: BorderRadius.circular(NovaRadii.md),
              boxShadow: [
                BoxShadow(
                  color: context.colors.primary.withValues(alpha: 0.35),
                  blurRadius: 12,
                  offset: const Offset(0, 4),
                ),
              ],
            ),
            child: const SizedBox(
              width: NovaSizes.createButton,
              height: 40,
              child: Icon(Icons.add_rounded, color: Colors.white, size: 28),
            ),
          ),
        ),
      ),
    ),
  );
}
