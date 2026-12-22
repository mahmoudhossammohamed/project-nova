import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/form_validators.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/shared/models/reauth.dart';

/// State behind [ReauthFields]: the typed password / second-factor code and
/// which of the optional parts are shown. Everything is held in memory only
/// and wiped by [dispose]; nothing is persisted or logged.
class ReauthController extends ChangeNotifier {
  /// [needsSecondFactor] shows the code field right away (the account has
  /// two-step verification).
  ReauthController({bool needsSecondFactor = false})
    : _secondFactorVisible = needsSecondFactor;

  /// Current password input.
  final password = TextEditingController();

  /// Authenticator or recovery code input.
  final code = TextEditingController();

  bool _noPassword = false;
  bool _useRecovery = false;
  bool _secondFactorVisible;

  /// The account was created through social sign-in and has no password.
  bool get noPassword => _noPassword;
  set noPassword(bool value) {
    if (_noPassword == value) return;
    _noPassword = value;
    password.clear();
    code.clear();
    notifyListeners();
  }

  /// The user types a recovery code instead of an authenticator code.
  bool get useRecovery => _useRecovery;
  set useRecovery(bool value) {
    if (_useRecovery == value) return;
    _useRecovery = value;
    code.clear();
    notifyListeners();
  }

  /// Whether the second-factor input is shown.
  bool get secondFactorVisible => _secondFactorVisible;
  set secondFactorVisible(bool value) {
    if (_secondFactorVisible == value) return;
    _secondFactorVisible = value;
    code.clear();
    notifyListeners();
  }

  /// The credentials to send: no password when [noPassword] is set or the
  /// field is empty, and a second factor only while its input is shown.
  Reauth toReauth() => Reauth(
    password: _noPassword ? null : password.text,
    emailCode: _noPassword && !_secondFactorVisible ? code.text.trim() : null,
    secondFactor: _secondFactorVisible
        ? (_useRecovery
              ? SecondFactor.recovery(code.text)
              : SecondFactor.code(code.text))
        : null,
  );

  /// Clears the typed code (after a rejected attempt).
  void clearCode() => code.clear();

  @override
  void dispose() {
    password.clear();
    code.clear();
    password.dispose();
    code.dispose();
    super.dispose();
  }
}

/// Re-authentication inputs for sensitive actions (delete account, change
/// e-mail, two-step verification changes, phone removal): the current
/// password, an opt-out for accounts without one, and an optional
/// authenticator/recovery code.
///
/// Place it inside a `Form`; its validators run with the form.
class ReauthFields extends StatelessWidget {
  /// Creates the inputs bound to [controller].
  const ReauthFields({
    required this.controller,
    super.key,
    this.enabled = true,
    this.passwordLabel,
    this.allowNoPassword = true,
    this.passwordError,
    this.codeError,
    this.onRequestEmailCode,
    this.onSubmit,
  });

  /// Holds the values and visibility flags.
  final ReauthController controller;

  /// Disables the inputs (while submitting).
  final bool enabled;

  /// Label of the password input (defaults to "Password").
  final String? passwordLabel;

  /// Offers the "my account has no password" switch.
  final bool allowNoPassword;

  /// Server-side error under the password input.
  final String? passwordError;

  /// Server-side error under the code input.
  final String? codeError;

  /// Only email changes and deletion support current-inbox re-authentication.
  final VoidCallback? onRequestEmailCode;

  /// Called when the last input's keyboard action is pressed.
  final VoidCallback? onSubmit;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final validators = FormValidators(l10n);
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) {
        final email =
            controller.noPassword &&
            !controller.secondFactorVisible &&
            onRequestEmailCode != null;
        final showCode = controller.secondFactorVisible || email;
        final recovery = controller.useRecovery;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!controller.noPassword)
              NovaTextField(
                controller: controller.password,
                label: passwordLabel ?? l10n.authPasswordLabel,
                enabled: enabled,
                forceLtr: true,
                obscure: true,
                textInputAction: showCode
                    ? TextInputAction.next
                    : TextInputAction.done,
                autofillHints: const [AutofillHints.password],
                errorText: passwordError,
                validator: validators.required,
                onFieldSubmitted: showCode ? null : (_) => onSubmit?.call(),
              ),
            if (allowNoPassword)
              CheckboxListTile(
                key: const ValueKey('reauth-no-password'),
                contentPadding: EdgeInsets.zero,
                controlAffinity: ListTileControlAffinity.leading,
                value: controller.noPassword,
                onChanged: enabled
                    ? (value) => controller.noPassword = value ?? false
                    : null,
                title: Text(
                  l10n.reauthNoPassword,
                  style: context.text.bodyMedium,
                ),
              ),
            if (showCode) ...[
              const SizedBox(height: NovaSpacing.sm),
              if (email)
                TextButton(
                  onPressed: enabled ? onRequestEmailCode : null,
                  child: Text(l10n.reauthSendEmailCode),
                )
              else
                Text(
                  l10n.reauthSecondFactorHint,
                  style: context.text.bodyMedium,
                ),
              const SizedBox(height: NovaSpacing.sm),
              NovaTextField(
                key: ValueKey(recovery ? 'reauth-recovery' : 'reauth-code'),
                controller: controller.code,
                label: email
                    ? l10n.reauthEmailCode
                    : recovery
                    ? l10n.mfaRecoveryCodeLabel
                    : l10n.mfaCodeLabel,
                enabled: enabled,
                forceLtr: true,
                keyboardType: recovery
                    ? TextInputType.visiblePassword
                    : TextInputType.number,
                textInputAction: TextInputAction.done,
                autofillHints: recovery
                    ? null
                    : const [AutofillHints.oneTimeCode],
                maxLength: recovery ? 40 : 6,
                inputFormatters: recovery
                    ? null
                    : [FilteringTextInputFormatter.digitsOnly],
                errorText: codeError,
                validator: recovery
                    ? validators.required
                    : validators.sixDigitCode,
                onFieldSubmitted: (_) => onSubmit?.call(),
              ),
              if (!email)
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: TextButton(
                    onPressed: enabled
                        ? () => controller.useRecovery = !recovery
                        : null,
                    child: Text(
                      recovery
                          ? l10n.mfaUseAuthenticatorCode
                          : l10n.mfaUseRecoveryCode,
                    ),
                  ),
                ),
            ],
          ],
        );
      },
    );
  }
}
