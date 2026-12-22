import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/features/push/push_service.dart';

final _pushPermissionProvider = FutureProvider.autoDispose<PushPermission>(
  (ref) => ref.watch(pushServiceProvider).permission(),
);

/// Asks the user to enable push notifications (shown only when a push
/// transport exists and permission was not decided yet).
class PushPermissionBanner extends ConsumerWidget {
  /// Creates the banner.
  const PushPermissionBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final permission = ref.watch(_pushPermissionProvider).value;
    if (permission != PushPermission.notDetermined) {
      return const SizedBox.shrink();
    }
    final l10n = context.l10n;
    return NovaBanner(
      message: l10n.pushEnablePrompt,
      actionLabel: l10n.pushEnableAction,
      onAction: () async {
        await ref.read(pushRegistrarProvider).enable();
        ref.invalidate(_pushPermissionProvider);
      },
    );
  }
}
