import 'package:flutter/widgets.dart';
import 'package:nova_app/core/l10n/generated/app_localizations.dart';

export 'package:nova_app/core/l10n/generated/app_localizations.dart';

/// `context.l10n` – the generated localisations for the current locale.
extension NovaL10nContext on BuildContext {
  /// Localised strings (`lib/core/l10n/arb/app_*.arb`).
  AppLocalizations get l10n => AppLocalizations.of(this);
}
