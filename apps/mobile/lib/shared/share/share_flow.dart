import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/chat/presentation/share/share_to_chat_sheet.dart';
import 'package:nova_app/shared/share/share_service.dart';
import 'package:nova_app/shared/video/video_repository.dart';

enum _ShareChoice { chat, external, copyLink }

/// The single share entry point of videos, profiles and projects: a sheet
/// offering "send in a message" (share-to-chat), the OS share sheet and
/// "copy link". Video shares are counted by the API with the matching
/// `channel` (`DIRECT_MESSAGE`, `EXTERNAL`, `COPY_LINK`); [onSharesCounted]
/// receives the new counter.
///
/// [username] is required for [ShareProfile] (the share URL is keyed by it).
Future<void> showShareFlow(
  BuildContext context,
  WidgetRef ref, {
  required ShareEntity entity,
  String? username,
  ValueChanged<int>? onSharesCounted,
}) async {
  final l10n = context.l10n;
  final choice = await showNovaBottomSheet<_ShareChoice>(
    context: context,
    builder: (sheetContext) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ListTile(
            leading: const Icon(Icons.send_rounded),
            title: Text(l10n.shareOptionChat),
            minTileHeight: NovaSizes.minTapTarget,
            onTap: () => Navigator.of(sheetContext).pop(_ShareChoice.chat),
          ),
          ListTile(
            leading: const Icon(Icons.ios_share_rounded),
            title: Text(l10n.shareOptionExternal),
            minTileHeight: NovaSizes.minTapTarget,
            onTap: () => Navigator.of(sheetContext).pop(_ShareChoice.external),
          ),
          ListTile(
            leading: const Icon(Icons.link_rounded),
            title: Text(l10n.shareOptionCopyLink),
            minTileHeight: NovaSizes.minTapTarget,
            onTap: () => Navigator.of(sheetContext).pop(_ShareChoice.copyLink),
          ),
        ],
      ),
    ),
  );
  if (choice == null || !context.mounted) return;
  try {
    switch (choice) {
      case _ShareChoice.chat:
        final sent = await showShareToChatSheet(context, entity);
        if (sent && entity is ShareVideo) {
          unawaited(
            _countVideoShare(
              ref,
              entity.videoId,
              ShareChannel.directMessage,
              onSharesCounted,
            ),
          );
        }
      case _ShareChoice.external:
        final url = await _url(
          ref,
          entity,
          username,
          ShareChannel.external,
          onSharesCounted,
        );
        await ref.read(sharePresenterProvider).share(url);
      case _ShareChoice.copyLink:
        final url = await _url(
          ref,
          entity,
          username,
          ShareChannel.copyLink,
          onSharesCounted,
        );
        await Clipboard.setData(ClipboardData(text: url));
        if (context.mounted) NovaSnack.show(context, l10n.shareLinkCopied);
    }
  } on AppFailure catch (failure) {
    if (context.mounted) NovaSnack.failure(context, failure);
  } on Object {
    if (context.mounted) NovaSnack.show(context, l10n.shareFailed);
  }
}

Future<String> _url(
  WidgetRef ref,
  ShareEntity entity,
  String? username,
  ShareChannel channel,
  ValueChanged<int>? onSharesCounted,
) async {
  final service = ref.read(shareServiceProvider);
  switch (entity) {
    case ShareVideo(:final videoId):
      final result = await ref
          .read(videoRepositoryProvider)
          .share(videoId, channel: channel);
      onSharesCounted?.call(result.sharesCount);
      return result.shareUrl;
    case ShareProject(:final projectId):
      return (await service.metadata(ShareKind.project, projectId)).url;
    case ShareProfile():
      return (await service.metadata(ShareKind.user, username!)).url;
  }
}

Future<void> _countVideoShare(
  WidgetRef ref,
  String videoId,
  ShareChannel channel,
  ValueChanged<int>? onSharesCounted,
) async {
  try {
    final result = await ref
        .read(videoRepositoryProvider)
        .share(videoId, channel: channel);
    onSharesCounted?.call(result.sharesCount);
  } on AppFailure {
    // Counting a share is best-effort.
  }
}
