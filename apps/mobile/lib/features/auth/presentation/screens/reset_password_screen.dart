import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/l10n/form_validators.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/form_submission.dart';
import 'package:nova_app/features/auth/auth_providers.dart';
import 'package:nova_app/features/auth/presentation/widgets/auth_scaffold.dart';
import 'package:nova_app/features/auth/presentation/widgets/password_strength_meter.dart';

/// Sets a new password using the `token` from the e-mail link
/// (`/reset-password?token=…`). A missing token or one the server rejects
/// leads to "request a new link".
class ResetPasswordScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const ResetPasswordScreen({super.key, this.token});

  /// Token from the deep link; `null`/empty shows the "link doesn’t work"
  /// state.
  final String? token;

  @override
  ConsumerState<ResetPasswordScreen> createState() =>
      _ResetPasswordScreenState();
}

class _ResetPasswordScreenState extends ConsumerState<ResetPasswordScreen>
    with FormSubmission<ResetPasswordScreen> {
  final _formKey = GlobalKey<FormState>();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  final _confirmFocus = FocusNode();
  bool _done = false;

  @override
  void dispose() {
    _password.dispose();
    _confirm.dispose();
    _confirmFocus.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    if (!_formKey.currentState!.validate()) return;
    final ok = await submit(
      () => ref
          .read(authRepositoryProvider)
          .resetPassword(token: widget.token!, newPassword: _password.text),
    );
    if (ok && mounted) setState(() => _done = true);
  }

  void _requestNewLink() => context.go(AppRoutes.forgotPassword);

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final validators = FormValidators(l10n);
    final token = widget.token;

    if (token == null || token.isEmpty) {
      return AuthScaffold(
        title: l10n.resetMissingTokenTitle,
        subtitle: l10n.resetMissingTokenBody,
        child: NovaButton(
          label: l10n.resetRequestNew,
          onPressed: _requestNewLink,
        ),
      );
    }

    if (_done) {
      return AuthScaffold(
        title: l10n.resetSuccessTitle,
        subtitle: l10n.resetSuccessBody,
        child: NovaButton(
          label: l10n.backToLogin,
          onPressed: () => context.go(AppRoutes.login),
        ),
      );
    }

    final tokenRejected =
        failure?.code == ApiErrorCode.tokenInvalid ||
        failure?.code == ApiErrorCode.tokenExpired;

    return AuthScaffold(
      title: l10n.resetTitle,
      subtitle: l10n.resetSubtitle,
      child: AutofillGroup(
        child: Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (hasGeneralFailure) ...[
                tokenRejected
                    ? NovaBanner(
                        kind: NovaBannerKind.error,
                        message: l10n.resetMissingTokenBody,
                        actionLabel: l10n.resetRequestNew,
                        onAction: _requestNewLink,
                      )
                    : NovaBanner.failure(context, failure!),
                const SizedBox(height: NovaSpacing.lg),
              ],
              NovaTextField(
                controller: _password,
                label: l10n.resetNewPasswordLabel,
                helper: l10n.registerPasswordHint,
                enabled: !isSubmitting,
                forceLtr: true,
                obscure: true,
                autofocus: true,
                textInputAction: TextInputAction.next,
                autofillHints: const [AutofillHints.newPassword],
                errorText: serverError('newPassword'),
                validator: validators.password,
                onChanged: (_) => setState(() {}),
                onFieldSubmitted: (_) => _confirmFocus.requestFocus(),
              ),
              PasswordStrengthMeter(password: _password.text),
              const SizedBox(height: NovaSpacing.lg),
              NovaTextField(
                controller: _confirm,
                focusNode: _confirmFocus,
                label: l10n.resetConfirmPasswordLabel,
                enabled: !isSubmitting,
                forceLtr: true,
                obscure: true,
                textInputAction: TextInputAction.done,
                autofillHints: const [AutofillHints.newPassword],
                validator: validators.confirmPassword(() => _password.text),
                onFieldSubmitted: (_) => _submit(),
              ),
              const SizedBox(height: NovaSpacing.xl),
              NovaButton(
                label: l10n.resetSubmit,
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
