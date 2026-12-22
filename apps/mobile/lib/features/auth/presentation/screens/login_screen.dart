import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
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
  final _password = TextEditingController();
  final _passwordFocus = FocusNode();

  @override
  void dispose() {
    _identifier.dispose();
    _password.dispose();
    _passwordFocus.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    if (!_formKey.currentState!.validate()) return;
    await submit(
      () => ref
          .read(authControllerProvider.notifier)
          .login(identifier: _identifier.text, password: _password.text),
    );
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
      title: l10n.loginTitle,
      subtitle: l10n.loginSubtitle,
      footer: registrationOpen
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
          ),
        ),
      ),
    );
  }
}
