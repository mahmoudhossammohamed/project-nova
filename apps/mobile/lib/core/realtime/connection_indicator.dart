import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/connectivity/connectivity_service.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/realtime/realtime_client.dart';
import 'package:nova_app/core/realtime/realtime_providers.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Thin "Connecting…" strip shown while the realtime connection is being
/// (re-)established. Hidden when connected, when intentionally disconnected
/// and while the device is offline (the offline banner covers that).
class RealtimeConnectionIndicator extends ConsumerWidget {
  /// Creates the indicator.
  const RealtimeConnectionIndicator({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final online = ref.watch(isOnlineProvider).valueOrNull ?? true;
    final state = ref.watch(realtimeConnectionProvider).valueOrNull;
    return RealtimeConnectionIndicatorView(
      visible: online && (state?.isConnecting ?? false),
    );
  }
}

/// Stateless rendering of [RealtimeConnectionIndicator].
class RealtimeConnectionIndicatorView extends StatelessWidget {
  /// Creates the view.
  const RealtimeConnectionIndicatorView({required this.visible, super.key});

  /// Whether the strip is shown.
  final bool visible;

  @override
  Widget build(BuildContext context) {
    if (!visible) return const SizedBox(width: double.infinity);
    final colors = context.colors;
    return Semantics(
      liveRegion: true,
      container: true,
      child: Container(
        width: double.infinity,
        color: colors.surfaceContainerHighest,
        padding: const EdgeInsetsDirectional.symmetric(
          horizontal: NovaSpacing.lg,
          vertical: NovaSpacing.xs,
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const SizedBox(
              width: 12,
              height: 12,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
            const SizedBox(width: NovaSpacing.sm),
            Text(
              context.l10n.realtimeConnecting,
              style: context.text.labelMedium,
            ),
          ],
        ),
      ),
    );
  }
}

/// Convenience: the status of the realtime client as a plain value.
RealtimeStatus realtimeStatusOf(WidgetRef ref) =>
    ref.watch(realtimeConnectionProvider).valueOrNull?.status ??
    RealtimeStatus.disconnected;
