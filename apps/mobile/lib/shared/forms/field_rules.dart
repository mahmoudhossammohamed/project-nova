import 'package:nova_app/core/l10n/generated/app_localizations.dart';

/// Validation rules shared by profile, project and portfolio forms.
/// Each returns a localised message or `null` when valid.
abstract final class FieldRules {
  /// Optional `https://` URL (API rule: https only).
  static String? httpsUrl(AppLocalizations l10n, String? value) {
    final text = value?.trim() ?? '';
    if (text.isEmpty) return null;
    final uri = Uri.tryParse(text);
    final ok =
        uri != null &&
        uri.scheme == 'https' &&
        uri.host.contains('.') &&
        text.length <= 2048;
    return ok ? null : l10n.validationHttpsUrl;
  }

  /// Required non-blank text.
  static String? requiredText(AppLocalizations l10n, String? value) =>
      (value ?? '').trim().isEmpty ? l10n.validationRequired : null;

  /// Optional text with a maximum length.
  static String? maxLength(AppLocalizations l10n, String? value, int max) =>
      (value ?? '').trim().length > max ? l10n.validationTooLong(max) : null;
}
