import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/config/package_info_provider.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/l10n/locale_controller.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/theme/theme_mode_controller.dart';
import 'package:nova_app/core/utils/external_link.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/auth/presentation/widgets/verify_email_banner.dart';
import 'package:nova_app/features/runtime_config/runtime_config_providers.dart';
import 'package:nova_app/features/settings/presentation/settings_providers.dart';

/// App settings: appearance (theme, language), account (email status, sign
/// out, sign out everywhere, delete account), legal links and about.
///
/// New settings sections from later waves (notifications, privacy, …) add a
/// `_Section` here or, when large, push their own route from a tile.
class SettingsScreen extends ConsumerWidget {
  /// Creates the screen.
  const SettingsScreen({super.key});

  Future<void> _logout(BuildContext context, WidgetRef ref) async {
    final l10n = context.l10n;
    final confirmed = await showNovaConfirmDialog(
      context: context,
      title: l10n.logoutConfirmTitle,
      message: l10n.logoutConfirmBody,
      confirmLabel: l10n.settingsLogout,
    );
    if (confirmed) await ref.read(authControllerProvider.notifier).logout();
  }

  Future<void> _logoutAll(BuildContext context, WidgetRef ref) async {
    final l10n = context.l10n;
    final confirmed = await showNovaConfirmDialog(
      context: context,
      title: l10n.logoutAllConfirmTitle,
      message: l10n.logoutAllConfirmBody,
      confirmLabel: l10n.settingsLogoutAll,
      destructive: true,
    );
    if (!confirmed) return;
    try {
      await ref.read(authControllerProvider.notifier).logoutAll();
    } on AppFailure catch (failure) {
      if (context.mounted) NovaSnack.failure(context, failure);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final user = ref.watch(currentUserProvider);
    final config = ref.watch(appConfigProvider);
    final themeMode = ref.watch(themeModeControllerProvider);
    final locale = ref.watch(localeControllerProvider);
    final verificationEnabled = ref.watch(featureFlagsProvider).verification;
    final packageInfo = ref.watch(packageInfoProvider).value;

    final themeLabels = {
      ThemeMode.system: l10n.themeSystem,
      ThemeMode.light: l10n.themeLight,
      ThemeMode.dark: l10n.themeDark,
    };
    final languageLabels = <String?, String>{
      null: l10n.languageSystem,
      'en': l10n.languageEnglish,
      'ar': l10n.languageArabic,
    };

    return Scaffold(
      appBar: AppBar(title: Text(l10n.settingsTitle)),
      body: SafeArea(
        child: MaxContentWidth(
          child: ListView(
            padding: const EdgeInsets.only(bottom: NovaSpacing.xxl),
            children: [
              const Padding(
                padding: EdgeInsets.fromLTRB(
                  NovaSpacing.lg,
                  NovaSpacing.sm,
                  NovaSpacing.lg,
                  0,
                ),
                child: VerifyEmailBanner(),
              ),
              _SectionHeader(l10n.settingsAppearance),
              ListTile(
                leading: const Icon(Icons.brightness_6_outlined),
                title: Text(l10n.settingsTheme),
                subtitle: Text(themeLabels[themeMode]!),
                onTap: () => _pickOne<ThemeMode>(
                  context,
                  title: l10n.settingsTheme,
                  value: themeMode,
                  options: themeLabels,
                  onSelected: ref.read(settingsProvider.notifier).setTheme,
                ),
              ),
              ListTile(
                leading: const Icon(Icons.language_rounded),
                title: Text(l10n.settingsLanguage),
                subtitle: Text(languageLabels[locale?.languageCode]!),
                onTap: () => _pickOne<String?>(
                  context,
                  title: l10n.settingsLanguage,
                  value: locale?.languageCode,
                  options: languageLabels,
                  onSelected: (code) => ref
                      .read(settingsProvider.notifier)
                      .setLanguage(code == null ? null : Locale(code)),
                ),
              ),
              if (user != null) ...[
                _SectionHeader(l10n.settingsAccount),
                for (final (icon, title, route) in [
                  (
                    Icons.person_outline_rounded,
                    l10n.editProfileTitle,
                    AppRoutes.editProfile,
                  ),
                  (
                    Icons.privacy_tip_outlined,
                    l10n.settingsPrivacy,
                    AppRoutes.settingsPrivacy,
                  ),
                  (
                    Icons.shield_outlined,
                    l10n.settingsSecurity,
                    AppRoutes.settingsSecurity,
                  ),
                  (
                    Icons.notifications_none_rounded,
                    l10n.settingsNotifications,
                    AppRoutes.settingsNotifications,
                  ),
                  (
                    Icons.block_rounded,
                    l10n.blockedUsersTitle,
                    AppRoutes.blockedUsers,
                  ),
                  (
                    Icons.data_usage_rounded,
                    l10n.settingsData,
                    AppRoutes.settingsData,
                  ),
                  if (verificationEnabled)
                    (
                      Icons.verified_outlined,
                      l10n.verificationTitle,
                      AppRoutes.verification,
                    ),
                ])
                  ListTile(
                    leading: Icon(icon),
                    title: Text(title),
                    trailing: const Icon(
                      Icons.arrow_forward_ios_rounded,
                      size: 16,
                    ),
                    onTap: () => context.push(route),
                  ),
                ListTile(
                  leading: const Icon(Icons.alternate_email_rounded),
                  title: Text(l10n.settingsEmail),
                  subtitle: Directionality(
                    textDirection: TextDirection.ltr,
                    child: Align(
                      alignment: AlignmentDirectional.centerStart,
                      child: Text(user.email),
                    ),
                  ),
                  trailing: user.emailVerified
                      ? Chip(
                          avatar: Icon(
                            Icons.verified_rounded,
                            size: 18,
                            color: context.nova.verified,
                          ),
                          label: Text(l10n.settingsEmailVerified),
                        )
                      : verificationEnabled
                      ? TextButton(
                          onPressed: () => context.push(AppRoutes.verifyEmail),
                          child: Text(l10n.settingsVerifyEmail),
                        )
                      : Text(l10n.settingsEmailNotVerified),
                ),
                ListTile(
                  leading: const Icon(Icons.logout_rounded),
                  title: Text(l10n.settingsLogout),
                  onTap: () => _logout(context, ref),
                ),
                ListTile(
                  leading: const Icon(Icons.devices_other_outlined),
                  title: Text(l10n.settingsLogoutAll),
                  onTap: () => _logoutAll(context, ref),
                ),
                ListTile(
                  leading: Icon(
                    Icons.delete_outline_rounded,
                    color: context.colors.error,
                  ),
                  title: Text(
                    l10n.settingsDeleteAccount,
                    style: TextStyle(color: context.colors.error),
                  ),
                  onTap: () => context.push(AppRoutes.deleteAccount),
                ),
              ],
              _SectionHeader(l10n.settingsLegal),
              ListTile(
                leading: const Icon(Icons.privacy_tip_outlined),
                title: Text(l10n.privacyPolicy),
                trailing: const _ExternalLinkIcon(),
                onTap: () => openExternalUrl(context, config.privacyPolicyUrl),
              ),
              ListTile(
                leading: const Icon(Icons.description_outlined),
                title: Text(l10n.termsOfService),
                trailing: const _ExternalLinkIcon(),
                onTap: () => openExternalUrl(context, config.termsOfServiceUrl),
              ),
              _SectionHeader(l10n.settingsAbout),
              ListTile(
                leading: const Icon(Icons.info_outline_rounded),
                title: Text(config.appName),
                subtitle: packageInfo == null
                    ? null
                    : Text(
                        l10n.settingsVersion(
                          packageInfo.version,
                          packageInfo.buildNumber,
                        ),
                      ),
              ),
              ListTile(
                leading: const Icon(Icons.article_outlined),
                title: Text(l10n.settingsLicenses),
                onTap: () => showLicensePage(
                  context: context,
                  applicationName: config.appName,
                  applicationVersion: packageInfo?.version,
                ),
              ),
              if (kDebugMode)
                ListTile(
                  leading: const Icon(Icons.palette_outlined),
                  title: Text(l10n.settingsDesignGallery),
                  onTap: () => context.push(AppRoutes.designGallery),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _pickOne<T>(
    BuildContext context, {
    required String title,
    required T value,
    required Map<T, String> options,
    required ValueChanged<T> onSelected,
  }) => showNovaBottomSheet<void>(
    context: context,
    builder: (sheetContext) => SafeArea(
      child: RadioGroup<T>(
        groupValue: value,
        onChanged: (selected) {
          Navigator.of(sheetContext).pop();
          if (selected is T) onSelected(selected);
        },
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(
                NovaSpacing.lg,
                NovaSpacing.sm,
                NovaSpacing.lg,
                NovaSpacing.xs,
              ),
              child: Align(
                alignment: AlignmentDirectional.centerStart,
                child: Semantics(
                  header: true,
                  child: Text(
                    title,
                    style: Theme.of(sheetContext).textTheme.titleMedium,
                  ),
                ),
              ),
            ),
            for (final entry in options.entries)
              RadioListTile<T>(value: entry.key, title: Text(entry.value)),
          ],
        ),
      ),
    ),
  );
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader(this.title);

  final String title;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsetsDirectional.fromSTEB(
      NovaSpacing.lg,
      NovaSpacing.xl,
      NovaSpacing.lg,
      NovaSpacing.xs,
    ),
    child: Semantics(
      header: true,
      child: Text(
        title,
        style: context.text.titleSmall?.copyWith(color: context.colors.primary),
      ),
    ),
  );
}

class _ExternalLinkIcon extends StatelessWidget {
  const _ExternalLinkIcon();

  @override
  Widget build(BuildContext context) =>
      const ExcludeSemantics(child: Icon(Icons.open_in_new_rounded, size: 18));
}
