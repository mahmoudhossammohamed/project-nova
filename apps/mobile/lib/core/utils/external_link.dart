import 'package:flutter/widgets.dart';
import 'package:nova_app/core/design_system/nova_feedback.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:url_launcher/url_launcher.dart';

/// Opens [url] in the system browser; shows a localised snackbar when it
/// cannot be opened. Only `http(s)` URLs are launched.
Future<void> openExternalUrl(BuildContext context, String url) async {
  final uri = Uri.tryParse(url);
  final allowed =
      uri != null && (uri.scheme == 'https' || uri.scheme == 'http');
  var opened = false;
  if (allowed) {
    try {
      opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    } on Object {
      opened = false;
    }
  }
  if (!opened && context.mounted) {
    NovaSnack.show(
      context,
      context.l10n.linkOpenFailed,
      kind: NovaSnackKind.error,
    );
  }
}
