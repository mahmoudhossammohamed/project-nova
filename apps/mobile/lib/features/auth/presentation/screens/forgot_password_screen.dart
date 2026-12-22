import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/form_validators.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/form_submission.dart';
import 'package:nova_app/features/auth/auth_providers.dart';
import 'package:nova_app/features/auth/presentation/widgets/auth_scaffold.dart';

/// Requests a password-reset e-mail. The API always answers 202 (no account
/// enumeration), so the confirmation copy never claims the address exists.
class ForgotPasswordScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const ForgotPasswordScreen({super.key});

  @override
  ConsumerState<ForgotPasswordScreen> createState() =>
      _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends ConsumerState<ForgotPasswordScreen>
    with FormSubmission<ForgotPasswordScreen> {
  final _formKey = GlobalKey<FormState>();
  final _email = TextEditingController();
  String? _sentTo;

  @override
  void dispose() {
    _email.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    if (!_formKey.currentState!.validate()) return;
    final email = _email.text.trim().toLowerCase();
    final ok = await submit(
      () => ref.read(authRepositoryProvider).forgotPassword(email: email),
    );
    if (ok && mounted) setState(() => _sentTo = email);
  }

  void _backToLogin() =>
      context.canPop() ? context.pop() : context.go(AppRoutes.login);

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final sentTo = _sentTo;

    if (sentTo != null) {
      return AuthScaffold(
        title: l10n.forgotSentTitle,
        subtitle: l10n.forgotSentBody(sentTo),
        showBack: true,
        child: NovaButton(
          label: l10n.backToLogin,
          variant: NovaButtonVariant.secondary,
          onPressed: _backToLogin,
        ),
      );
    }

    return AuthScaffold(
      title: l10n.forgotTitle,
      subtitle: l10n.forgotSubtitle,
      showBack: true,
      child: AutofillGroup(
        child: Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (hasGeneralFailure) ...[
                NovaBanner.failure(context, failure!),
                const SizedBox(height: NovaSpacing.lg),
              ],
              NovaTextField(
                controller: _email,
                label: l10n.authEmailLabel,
                enabled: !isSubmitting,
                forceLtr: true,
                autofocus: true,
                keyboardType: TextInputType.emailAddress,
                textInputAction: TextInputAction.done,
                autofillHints: const [AutofillHints.email],
                errorText: serverError('email'),
                validator: FormValidators(l10n).email,
                onFieldSubmitted: (_) => _submit(),
              ),
              const SizedBox(height: NovaSpacing.xl),
              NovaButton(
                label: l10n.forgotSubmit,
                isLoading: isSubmitting,
                onPressed: _submit,
              ),
              const SizedBox(height: NovaSpacing.sm),
              NovaButton(
                label: l10n.backToLogin,
                variant: NovaButtonVariant.ghost,
                onPressed: isSubmitting ? null : _backToLogin,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
