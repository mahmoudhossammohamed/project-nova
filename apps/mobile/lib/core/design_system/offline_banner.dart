import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/connectivity/connectivity_service.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Collapsing "You're offline" strip; the pure view behind [OfflineBanner].
class OfflineBannerView extends StatelessWidget {
  /// Creates the view; [visible] animates the height.
  const OfflineBannerView({required this.visible, super.key});

  /// Whether the banner is expanded.
  final bool visible;

  @override
  Widget build(BuildContext context) {
    final nova = context.nova;
    return AnimatedSize(
      duration: NovaMotion.normal,
      curve: NovaMotion.standard,
      alignment: AlignmentDirectional.topCenter,
      child: visible
          ? Semantics(
              liveRegion: true,
              container: true,
              child: Material(
                color: nova.warning,
                child: SafeArea(
                  bottom: false,
                  child: Padding(
                    padding: const EdgeInsetsDirectional.symmetric(
                      horizontal: NovaSpacing.lg,
                      vertical: NovaSpacing.sm,
                    ),
                    child: Row(
                      children: [
                        Icon(
                          Icons.wifi_off_rounded,
                          size: 18,
                          color: nova.onWarning,
                        ),
                        const SizedBox(width: NovaSpacing.sm),
                        Expanded(
                          child: Text(
                            context.l10n.offlineBanner,
                            style: context.text.labelLarge?.copyWith(
                              color: nova.onWarning,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            )
          : const SizedBox(width: double.infinity),
    );
  }
}

/// Shows [OfflineBannerView] whenever `isOnlineProvider` reports no network.
/// Place it above the page content (the app shell does this for you).
class OfflineBanner extends ConsumerWidget {
  /// Creates the banner.
  const OfflineBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final online = ref.watch(isOnlineProvider).valueOrNull ?? true;
    return OfflineBannerView(visible: !online);
  }
}

/// Stacks the offline banner above [child] and, while the banner is shown,
/// removes the top safe-area inset from [child]'s `MediaQuery` (the banner
/// already consumed it), so `AppBar`/`SafeArea` below do not pad twice.
///
/// Used by the app shell and the auth scaffold; wrap any other root-level
/// full-screen route the same way.
class OfflineBannerScope extends ConsumerWidget {
  /// Creates the scope.
  const OfflineBannerScope({required this.child, super.key});

  /// Page content.
  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final online = ref.watch(isOnlineProvider).valueOrNull ?? true;
    return Column(
      children: [
        OfflineBannerView(visible: !online),
        Expanded(
          child: MediaQuery.removePadding(
            context: context,
            removeTop: !online,
            child: child,
          ),
        ),
      ],
    );
  }
}
