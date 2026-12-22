import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/form_validators.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/form_submission.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/profile/data/profile_repository.dart';
import 'package:nova_app/features/settings/data/settings_repository.dart';
import 'package:nova_app/features/settings/domain/settings_models.dart';
import 'package:nova_app/features/settings/presentation/settings_providers.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';

/// Scaffold shared by the settings sub-screens.
class SettingsPage extends StatelessWidget {
  /// Creates the page.
  const SettingsPage({required this.title, required this.children, super.key});

  /// App bar title.
  final String title;

  /// Body rows.
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(title)),
    body: SafeArea(
      child: MaxContentWidth(
        child: ListView(
          padding: const EdgeInsets.only(bottom: NovaSpacing.xxl),
          children: children,
        ),
      ),
    ),
  );
}

Future<void> _guard(BuildContext context, Future<void> Function() run) async {
  try {
    await run();
  } on AppFailure catch (failure) {
    if (context.mounted) NovaSnack.failure(context, failure);
  }
}

/// Privacy: private account, messaging, activity status, downloads, liked
/// videos visibility.
class PrivacySettingsScreen extends ConsumerWidget {
  /// Creates the screen.
  const PrivacySettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final settings = ref.watch(settingsProvider);
    final me = ref.watch(currentUserProvider);
    final notifier = ref.read(settingsProvider.notifier);
    final labels = {
      'EVERYONE': l10n.whoEveryone,
      'FOLLOWERS': l10n.whoFollowers,
      'NOBODY': l10n.whoNobody,
    };
    return SettingsPage(
      title: l10n.settingsPrivacy,
      children: [
        SwitchListTile(
          title: Text(l10n.privacyPrivateAccount),
          subtitle: Text(l10n.privacyPrivateAccountHint),
          value: me?.isPrivate ?? false,
          onChanged: (v) => _guard(context, () async {
            await ref.read(profileRepositoryProvider).setPrivate(isPrivate: v);
            await ref.read(authControllerProvider.notifier).refreshMe();
          }),
        ),
        ListTile(
          title: Text(l10n.privacyWhoCanMessage),
          subtitle: Text(
            labels[settings.whoCanMessage] ?? settings.whoCanMessage,
          ),
          onTap: () async {
            final picked = await showNovaBottomSheet<String>(
              context: context,
              builder: (sheet) => SafeArea(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    for (final e in labels.entries)
                      ListTile(
                        title: Text(e.value),
                        trailing: e.key == settings.whoCanMessage
                            ? const Icon(Icons.check_rounded)
                            : null,
                        onTap: () => Navigator.of(sheet).pop(e.key),
                      ),
                  ],
                ),
              ),
            );
            if (picked != null && context.mounted) {
              await _guard(
                context,
                () => notifier.update({'whoCanMessage': picked}),
              );
            }
          },
        ),
        for (final (title, key, value) in [
          (
            l10n.privacyActivityStatus,
            'showActivityStatus',
            settings.showActivityStatus,
          ),
          (
            l10n.privacyAllowDownloads,
            'allowDownloads',
            settings.allowDownloads,
          ),
          (l10n.privacyShowLiked, 'showLikedVideos', settings.showLikedVideos),
        ])
          SwitchListTile(
            title: Text(title),
            value: value,
            onChanged: (v) => _guard(context, () => notifier.update({key: v})),
          ),
      ],
    );
  }
}

/// Data preferences: data saver, autoplay on cellular, analytics opt-in,
/// export.
class DataSettingsScreen extends ConsumerWidget {
  /// Creates the screen.
  const DataSettingsScreen({super.key});

  Future<void> _export(BuildContext context, WidgetRef ref) =>
      _guard(context, () async {
        final data = await ref.read(settingsRepositoryProvider).dataExport();
        final text = const JsonEncoder.withIndent('  ').convert(data);
        await Clipboard.setData(ClipboardData(text: text));
        if (context.mounted) {
          NovaSnack.success(context, context.l10n.dataExportCopied);
        }
      });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final s = ref.watch(settingsProvider);
    final notifier = ref.read(settingsProvider.notifier);
    return SettingsPage(
      title: l10n.settingsData,
      children: [
        for (final (title, hint, key, value) in [
          (l10n.dataSaver, l10n.dataSaverHint, 'dataSaver', s.dataSaver),
          (
            l10n.dataAutoplayCellular,
            l10n.dataAutoplayCellularHint,
            'autoplayOnCellular',
            s.autoplayOnCellular,
          ),
          (
            l10n.dataAnalytics,
            l10n.dataAnalyticsHint,
            'analyticsOptIn',
            s.analyticsOptIn,
          ),
        ])
          SwitchListTile(
            title: Text(title),
            subtitle: Text(hint),
            value: value,
            onChanged: (v) => _guard(context, () => notifier.update({key: v})),
          ),
        ListTile(
          leading: const Icon(Icons.download_outlined),
          title: Text(l10n.dataExport),
          subtitle: Text(l10n.dataExportHint),
          onTap: () => _export(context, ref),
        ),
      ],
    );
  }
}

/// Per-group notification preferences.
class NotificationPrefsScreen extends ConsumerWidget {
  /// Creates the screen.
  const NotificationPrefsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final value = ref.watch(notificationPrefsProvider);
    final names = {
      'likes': l10n.notifGroupLikes,
      'comments': l10n.notifGroupComments,
      'followers': l10n.notifGroupFollowers,
      'mentions': l10n.notifGroupMentions,
      'messages': l10n.notifGroupMessages,
      'projects': l10n.notifGroupProjects,
      'system': l10n.notifGroupSystem,
    };
    return Scaffold(
      appBar: AppBar(title: Text(l10n.settingsNotifications)),
      body: SafeArea(
        child: MaxContentWidth(
          child: AsyncValueView<NotificationPrefs>(
            value: value,
            onRetry: () => ref.invalidate(notificationPrefsProvider),
            data: (prefs) => ListView(
              children: [
                for (final g in NotificationPrefs.groupKeys) ...[
                  Padding(
                    padding: const EdgeInsetsDirectional.fromSTEB(
                      NovaSpacing.lg,
                      NovaSpacing.lg,
                      NovaSpacing.lg,
                      0,
                    ),
                    child: Semantics(
                      header: true,
                      child: Text(
                        names[g]!,
                        style: context.text.titleSmall?.copyWith(
                          color: context.colors.primary,
                        ),
                      ),
                    ),
                  ),
                  SwitchListTile(
                    title: Text(l10n.notifChannelInApp),
                    value: prefs.of(g).inApp,
                    onChanged: (v) => _guard(
                      context,
                      () => ref
                          .read(notificationPrefsProvider.notifier)
                          .setChannel(g, inApp: v),
                    ),
                  ),
                  SwitchListTile(
                    title: Text(l10n.notifChannelPush),
                    value: prefs.of(g).push,
                    onChanged: (v) => _guard(
                      context,
                      () => ref
                          .read(notificationPrefsProvider.notifier)
                          .setChannel(g, push: v),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Security hub: password, email, sessions, sign out everywhere.
class SecuritySettingsScreen extends ConsumerWidget {
  /// Creates the screen.
  const SecuritySettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final me = ref.watch(currentUserProvider);
    return SettingsPage(
      title: l10n.settingsSecurity,
      children: [
        ListTile(
          leading: const Icon(Icons.lock_outline_rounded),
          title: Text(l10n.changePasswordTitle),
          onTap: () => context.push('/settings/security/password'),
        ),
        ListTile(
          leading: const Icon(Icons.alternate_email_rounded),
          title: Text(l10n.changeEmailTitle),
          subtitle: me == null
              ? null
              : Directionality(
                  textDirection: TextDirection.ltr,
                  child: Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: Text(
                      '${me.email} · ${me.emailVerified ? l10n.settingsEmailVerified : l10n.settingsEmailNotVerified}',
                    ),
                  ),
                ),
          onTap: () => context.push('/settings/security/email'),
        ),
        ListTile(
          leading: const Icon(Icons.devices_other_outlined),
          title: Text(l10n.sessionsTitle),
          onTap: () => context.push('/settings/security/sessions'),
        ),
        ListTile(
          leading: const Icon(Icons.logout_rounded),
          title: Text(l10n.settingsLogoutAll),
          onTap: () async {
            final ok = await showNovaConfirmDialog(
              context: context,
              title: l10n.logoutAllConfirmTitle,
              message: l10n.logoutAllConfirmBody,
              confirmLabel: l10n.settingsLogoutAll,
              destructive: true,
            );
            if (ok && context.mounted) {
              await _guard(
                context,
                () => ref.read(authControllerProvider.notifier).logoutAll(),
              );
            }
          },
        ),
      ],
    );
  }
}

/// Sessions list with revoke.
class SessionsScreen extends ConsumerWidget {
  /// Creates the screen.
  const SessionsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final value = ref.watch(sessionsProvider);
    final locale = MaterialLocalizations.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(l10n.sessionsTitle)),
      body: SafeArea(
        child: MaxContentWidth(
          child: AsyncValueView<List<SessionView>>(
            value: value,
            onRetry: () => ref.invalidate(sessionsProvider),
            data: (sessions) => RefreshIndicator(
              onRefresh: () async => ref.refresh(sessionsProvider.future),
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                children: [
                  for (final s in sessions)
                    ListTile(
                      leading: const Icon(Icons.phone_android_rounded),
                      title: Text(
                        s.deviceName.isEmpty
                            ? l10n.sessionUnknownDevice
                            : s.deviceName,
                      ),
                      subtitle: Text(
                        [
                          if (s.isCurrent) l10n.sessionThisDevice,
                          if (s.lastUsedAt != null)
                            locale.formatMediumDate(s.lastUsedAt!.toLocal()),
                          if (s.ipAddress != null) s.ipAddress!,
                        ].join(' · '),
                      ),
                      trailing: s.isCurrent
                          ? null
                          : TextButton(
                              onPressed: () => _guard(
                                context,
                                () => ref
                                    .read(sessionsProvider.notifier)
                                    .revoke(s),
                              ),
                              child: Text(l10n.sessionRevoke),
                            ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Change password form.
class ChangePasswordScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const ChangePasswordScreen({super.key});

  @override
  ConsumerState<ChangePasswordScreen> createState() =>
      _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends ConsumerState<ChangePasswordScreen>
    with FormSubmission<ChangePasswordScreen> {
  final _key = GlobalKey<FormState>();
  final _current = TextEditingController();
  final _next = TextEditingController();
  final _confirm = TextEditingController();

  @override
  void dispose() {
    _current.dispose();
    _next.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_key.currentState!.validate()) return;
    final ok = await submit(
      () => ref
          .read(settingsRepositoryProvider)
          .changePassword(
            currentPassword: _current.text,
            newPassword: _next.text,
          ),
    );
    if (ok && mounted) {
      NovaSnack.success(context, context.l10n.changePasswordDone);
      context.pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final v = FormValidators(l10n);
    return Scaffold(
      appBar: AppBar(title: Text(l10n.changePasswordTitle)),
      body: SafeArea(
        child: Form(
          key: _key,
          child: ListView(
            padding: NovaSpacing.page,
            children: [
              MaxContentWidth(
                maxWidth: NovaSizes.maxFormWidth,
                child: Column(
                  children: [
                    if (hasGeneralFailure)
                      NovaBanner.failure(context, failure!),
                    NovaTextField(
                      label: l10n.changePasswordCurrent,
                      controller: _current,
                      obscure: true,
                      validator: v.required,
                      errorText: serverError('currentPassword'),
                    ),
                    NovaTextField(
                      label: l10n.changePasswordNew,
                      controller: _next,
                      obscure: true,
                      validator: v.password,
                      errorText: serverError('newPassword'),
                    ),
                    NovaTextField(
                      label: l10n.changePasswordConfirm,
                      controller: _confirm,
                      obscure: true,
                      validator: v.confirmPassword(() => _next.text),
                    ),
                    const SizedBox(height: NovaSpacing.lg),
                    NovaButton(
                      label: l10n.commonSave,
                      isLoading: isSubmitting,
                      onPressed: _save,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Change email form (verification mail goes to the new address).
class ChangeEmailScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const ChangeEmailScreen({super.key});

  @override
  ConsumerState<ChangeEmailScreen> createState() => _ChangeEmailScreenState();
}

class _ChangeEmailScreenState extends ConsumerState<ChangeEmailScreen>
    with FormSubmission<ChangeEmailScreen> {
  final _key = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_key.currentState!.validate()) return;
    final ok = await submit(
      () => ref
          .read(settingsRepositoryProvider)
          .changeEmail(newEmail: _email.text.trim(), password: _password.text),
    );
    if (ok && mounted) {
      NovaSnack.success(context, context.l10n.changeEmailSent);
      context.pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final v = FormValidators(l10n);
    return Scaffold(
      appBar: AppBar(title: Text(l10n.changeEmailTitle)),
      body: SafeArea(
        child: Form(
          key: _key,
          child: ListView(
            padding: NovaSpacing.page,
            children: [
              MaxContentWidth(
                maxWidth: NovaSizes.maxFormWidth,
                child: Column(
                  children: [
                    if (hasGeneralFailure)
                      NovaBanner.failure(context, failure!),
                    NovaTextField(
                      label: l10n.changeEmailNew,
                      controller: _email,
                      forceLtr: true,
                      keyboardType: TextInputType.emailAddress,
                      validator: v.email,
                      errorText: serverError('newEmail'),
                    ),
                    NovaTextField(
                      label: l10n.changeEmailPassword,
                      controller: _password,
                      obscure: true,
                      validator: v.required,
                      errorText: serverError('password'),
                    ),
                    const SizedBox(height: NovaSpacing.lg),
                    NovaButton(
                      label: l10n.changeEmailSubmit,
                      isLoading: isSubmitting,
                      onPressed: _save,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Verification request (feature-flagged by the router/home tile).
class VerificationScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const VerificationScreen({super.key});

  @override
  ConsumerState<VerificationScreen> createState() => _VerificationScreenState();
}

class _VerificationScreenState extends ConsumerState<VerificationScreen>
    with FormSubmission<VerificationScreen> {
  final _key = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _statement = TextEditingController();
  final _links = TextEditingController();

  @override
  void dispose() {
    _name.dispose();
    _statement.dispose();
    _links.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (!_key.currentState!.validate()) return;
    final links = _links.text
        .split(RegExp(r'[\s,]+'))
        .where((e) => e.isNotEmpty)
        .toList();
    final ok = await submit(
      () => ref
          .read(settingsRepositoryProvider)
          .requestVerification(
            fullName: _name.text.trim(),
            statement: _statement.text.trim(),
            links: links,
          ),
    );
    if (ok && mounted) ref.invalidate(verificationStatusProvider);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final status = ref.watch(verificationStatusProvider);
    return Scaffold(
      appBar: AppBar(title: Text(l10n.verificationTitle)),
      body: SafeArea(
        child: MaxContentWidth(
          maxWidth: NovaSizes.maxFormWidth,
          child: AsyncValueView<VerificationStatus?>(
            value: status,
            onRetry: () => ref.invalidate(verificationStatusProvider),
            data: (current) {
              final blocking =
                  current != null &&
                  (current.status == 'PENDING' || current.status == 'APPROVED');
              if (blocking) {
                return EmptyState(
                  icon: current.status == 'APPROVED'
                      ? Icons.verified_rounded
                      : Icons.hourglass_top_rounded,
                  title: current.status == 'APPROVED'
                      ? l10n.verificationApproved
                      : l10n.verificationPending,
                  message: current.note,
                );
              }
              return Form(
                key: _key,
                child: ListView(
                  padding: NovaSpacing.page,
                  children: [
                    if (current != null)
                      Padding(
                        padding: const EdgeInsets.only(bottom: NovaSpacing.md),
                        child: Text(
                          '${l10n.verificationRejected}${current.note == null ? '' : ' — ${current.note}'}',
                          style: TextStyle(color: context.colors.error),
                        ),
                      ),
                    if (hasGeneralFailure)
                      NovaBanner.failure(context, failure!),
                    Text(l10n.verificationIntro),
                    NovaTextField(
                      label: l10n.verificationFullName,
                      controller: _name,
                      validator: FormValidators(l10n).required,
                    ),
                    NovaTextField(
                      label: l10n.verificationStatement,
                      controller: _statement,
                      maxLines: 4,
                      maxLength: 1000,
                      validator: FormValidators(l10n).required,
                    ),
                    NovaTextField(
                      label: l10n.verificationLinks,
                      controller: _links,
                      forceLtr: true,
                      maxLines: 3,
                      keyboardType: TextInputType.url,
                    ),
                    const SizedBox(height: NovaSpacing.lg),
                    NovaButton(
                      label: l10n.verificationSubmit,
                      isLoading: isSubmitting,
                      onPressed: _send,
                    ),
                  ],
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}
