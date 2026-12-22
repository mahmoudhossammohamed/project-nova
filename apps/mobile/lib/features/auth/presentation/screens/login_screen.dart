import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/form_validators.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/form_submission.dart';
import 'package:nova_app/core/utils/relative_time.dart';
import 'package:nova_app/features/auth/domain/entities/auth_state.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/auth/presentation/widgets/auth_scaffold.dart';
import 'package:nova_app/features/runtime_config/runtime_config_providers.dart';
import 'package:nova_app/shared/models/reauth.dart';

/// Sign-in with email **or** username. On success the router's auth guard
/// moves on to `from` (or Home); the screen itself does not navigate.
class LoginScreen extends ConsumerStatefulWidget {
  /// Creates the screen. [from] is carried only to forward it to register.
  const LoginScreen({super.key, this.from});

  /// Location to open after signing in (validated by the router).
  final String? from;

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen>
    with FormSubmission<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _identifier = TextEditingController();
  // The password lives only in this in-memory controller; it is never
  // persisted, logged or handed to anything but the sign-in request.
  final _password = TextEditingController();
  final _code = TextEditingController();
  final _passwordFocus = FocusNode();
  final _codeFocus = FocusNode();

  /// Second step: the password was accepted and the account has two-step
  /// verification, so a code is needed to finish.
  bool _mfaStep = false;
  bool _useRecovery = false;

  @override
  void dispose() {
    _identifier.dispose();
    _password.dispose();
    _code.dispose();
    _passwordFocus.dispose();
    _codeFocus.dispose();
    super.dispose();
  }

  SecondFactor? get _secondFactor {
    if (!_mfaStep) return null;
    return _useRecovery
        ? SecondFactor.recovery(_code.text)
        : SecondFactor.code(_code.text);
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    if (!_formKey.currentState!.validate()) return;
    final ok = await submit(
      () => ref
          .read(authControllerProvider.notifier)
          .login(
            identifier: _identifier.text,
            password: _password.text,
            secondFactor: _secondFactor,
          ),
    );
    if (ok || !mounted) return;
    final error = failure;
    if (!_mfaStep && error is UnauthorizedFailure && error.isMfaRequired) {
      // Not an error: the password was right, ask for the second factor.
      setFailure(null);
      setState(() => _mfaStep = true);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _codeFocus.requestFocus();
      });
    } else if (_mfaStep) {
      // A wrong/used code must never be retried by accident.
      _code.clear();
    }
  }

  void _backToCredentials() {
    setFailure(null);
    setState(() {
      _mfaStep = false;
      _useRecovery = false;
      _code.clear();
    });
  }

  void _toggleRecovery() {
    setFailure(null);
    setState(() {
      _useRecovery = !_useRecovery;
      _code.clear();
    });
  }

  String? _noticeFor(BuildContext context, AuthState auth) {
    final l10n = context.l10n;
    if (auth is! AuthUnauthenticated) return null;
    return switch (auth.reason) {
      SignedOutReason.sessionExpired => l10n.loginSessionExpired,
      SignedOutReason.deletionScheduled when auth.deletionScheduledAt != null =>
        l10n.loginDeletionScheduled(
          formatDate(l10n, auth.deletionScheduledAt!),
        ),
      _ => null,
    };
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final validators = FormValidators(l10n);
    final notice = _noticeFor(context, ref.watch(authStateProvider));
    final registrationOpen = ref.watch(featureFlagsProvider).registration;

    return AuthScaffold(
      title: _mfaStep ? l10n.loginMfaTitle : l10n.loginTitle,
      subtitle: _mfaStep
          ? (_useRecovery
                ? l10n.loginMfaRecoverySubtitle
                : l10n.loginMfaSubtitle)
          : l10n.loginSubtitle,
      footer: registrationOpen && !_mfaStep
          ? AuthSwitchPrompt(
              prompt: l10n.loginNoAccount,
              actionLabel: l10n.loginCreateAccount,
              onAction: () => context.push(
                AppRoutes.withReturn(AppRoutes.register, widget.from),
              ),
            )
          : null,
      child: AutofillGroup(
        child: Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (notice != null) ...[
                NovaBanner(message: notice),
                const SizedBox(height: NovaSpacing.lg),
              ],
              if (hasGeneralFailure) ...[
                NovaBanner.failure(context, failure!),
                const SizedBox(height: NovaSpacing.lg),
              ],
              if (_mfaStep) ...[
                NovaTextField(
                  key: ValueKey(_useRecovery ? 'recovery-code' : 'mfa-code'),
                  controller: _code,
                  focusNode: _codeFocus,
                  label: _useRecovery
                      ? l10n.mfaRecoveryCodeLabel
                      : l10n.mfaCodeLabel,
                  enabled: !isSubmitting,
                  forceLtr: true,
                  autofocus: true,
                  keyboardType: _useRecovery
                      ? TextInputType.visiblePassword
                      : TextInputType.number,
                  textInputAction: TextInputAction.done,
                  autofillHints: _useRecovery
                      ? null
                      : const [AutofillHints.oneTimeCode],
                  maxLength: _useRecovery ? 40 : 6,
                  inputFormatters: _useRecovery
                      ? null
                      : [FilteringTextInputFormatter.digitsOnly],
                  errorText:
                      serverError('mfaCode') ?? serverError('recoveryCode'),
                  validator: _useRecovery
                      ? validators.required
                      : validators.sixDigitCode,
                  onFieldSubmitted: (_) => _submit(),
                ),
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: TextButton(
                    onPressed: isSubmitting ? null : _toggleRecovery,
                    child: Text(
                      _useRecovery
                          ? l10n.mfaUseAuthenticatorCode
                          : l10n.mfaUseRecoveryCode,
                    ),
                  ),
                ),
                const SizedBox(height: NovaSpacing.sm),
                NovaButton(
                  label: l10n.loginMfaSubmit,
                  isLoading: isSubmitting,
                  onPressed: _submit,
                ),
                const SizedBox(height: NovaSpacing.sm),
                NovaButton(
                  label: l10n.loginMfaBack,
                  variant: NovaButtonVariant.ghost,
                  onPressed: isSubmitting ? null : _backToCredentials,
                ),
              ] else ...[
                NovaTextField(
                  controller: _identifier,
                  label: l10n.loginIdentifierLabel,
                  enabled: !isSubmitting,
                  forceLtr: true,
                  autofocus: true,
                  keyboardType: TextInputType.emailAddress,
                  textInputAction: TextInputAction.next,
                  autofillHints: const [
                    AutofillHints.username,
                    AutofillHints.email,
                  ],
                  errorText: serverError('identifier'),
                  validator: validators.identifier,
                  onFieldSubmitted: (_) => _passwordFocus.requestFocus(),
                ),
                const SizedBox(height: NovaSpacing.lg),
                NovaTextField(
                  controller: _password,
                  focusNode: _passwordFocus,
                  label: l10n.authPasswordLabel,
                  enabled: !isSubmitting,
                  forceLtr: true,
                  obscure: true,
                  textInputAction: TextInputAction.done,
                  autofillHints: const [AutofillHints.password],
                  errorText: serverError('password'),
                  validator: validators.required,
                  onFieldSubmitted: (_) => _submit(),
                ),
                Align(
                  alignment: AlignmentDirectional.centerEnd,
                  child: TextButton(
                    onPressed: isSubmitting
                        ? null
                        : () => context.push(AppRoutes.forgotPassword),
                    child: Text(l10n.loginForgotPassword),
                  ),
                ),
                const SizedBox(height: NovaSpacing.sm),
                NovaButton(
                  label: l10n.loginSubmit,
                  isLoading: isSubmitting,
                  onPressed: _submit,
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
