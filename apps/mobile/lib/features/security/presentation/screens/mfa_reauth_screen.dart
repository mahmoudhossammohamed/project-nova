import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/form_submission.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/security/data/security_repository.dart';
import 'package:nova_app/features/security/presentation/security_providers.dart';
import 'package:nova_app/features/security/presentation/widgets/recovery_codes_view.dart';
import 'package:nova_app/shared/widgets/reauth_fields.dart';

/// What the re-authentication screen does once the password and a second
/// factor were accepted.
enum MfaReauthAction {
  /// `POST /auth/mfa/disable`.
  disable,

  /// `POST /auth/mfa/recovery-codes` (replaces every old code).
  regenerate,
}

/// Password + authenticator/recovery code form that turns two-step
/// verification off or issues new recovery codes.
class MfaReauthScreen extends ConsumerStatefulWidget {
  /// Creates the screen for [action].
  const MfaReauthScreen({required this.action, super.key});

  /// The sensitive operation to confirm.
  final MfaReauthAction action;

  @override
  ConsumerState<MfaReauthScreen> createState() => _MfaReauthScreenState();
}

class _MfaReauthScreenState extends ConsumerState<MfaReauthScreen>
    with FormSubmission<MfaReauthScreen> {
  final _formKey = GlobalKey<FormState>();
  final _reauth = ReauthController(needsSecondFactor: true);
  List<String>? _recoveryCodes;

  @override
  void dispose() {
    _reauth.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    if (!_formKey.currentState!.validate()) return;
    final repository = ref.read(securityRepositoryProvider);
    final credentials = _reauth.toReauth();
    List<String>? codes;
    final ok = await submit(() async {
      switch (widget.action) {
        case MfaReauthAction.disable:
          await repository.disableMfa(credentials);
        case MfaReauthAction.regenerate:
          codes = await repository.regenerateRecoveryCodes(credentials);
      }
    });
    if (!mounted) return;
    if (!ok) {
      if (failure?.code == ApiErrorCode.mfaInvalid) _reauth.clearCode();
      return;
    }
    ref.invalidate(mfaStatusProvider);
    try {
      await ref.read(authControllerProvider.notifier).refreshMe();
    } on AppFailure {
      // Best effort: the status screen re-reads the server state anyway.
    }
    if (!mounted) return;
    if (widget.action == MfaReauthAction.disable) {
      NovaSnack.success(context, context.l10n.mfaDisabledDone);
      context.pop();
    } else {
      setState(() => _recoveryCodes = codes);
    }
  }

  void _finish() {
    setState(() => _recoveryCodes = null);
    context.pop();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final disabling = widget.action == MfaReauthAction.disable;
    final codes = _recoveryCodes;
    return PopScope(
      canPop: codes == null,
      child: Scaffold(
        appBar: AppBar(
          title: Text(
            disabling ? l10n.mfaDisableTitle : l10n.mfaRegenerateTitle,
          ),
          automaticallyImplyLeading: codes == null,
        ),
        body: SafeArea(
          child: MaxContentWidth(
            maxWidth: NovaSizes.maxFormWidth,
            child: codes != null
                ? ListView(
                    padding: NovaSpacing.page,
                    children: [
                      RecoveryCodesView(codes: codes, onDone: _finish),
                    ],
                  )
                : Form(
                    key: _formKey,
                    child: ListView(
                      padding: NovaSpacing.page,
                      children: [
                        Text(
                          disabling
                              ? l10n.mfaDisableBody
                              : l10n.mfaRegenerateBody,
                          style: context.text.bodyMedium,
                        ),
                        const SizedBox(height: NovaSpacing.lg),
                        if (hasGeneralFailure) ...[
                          NovaBanner.failure(context, failure!),
                          const SizedBox(height: NovaSpacing.lg),
                        ],
                        ReauthFields(
                          controller: _reauth,
                          enabled: !isSubmitting,
                          passwordError: serverError('password'),
                          codeError:
                              serverError('mfaCode') ??
                              serverError('recoveryCode'),
                          onSubmit: _submit,
                        ),
                        const SizedBox(height: NovaSpacing.lg),
                        NovaButton(
                          label: disabling
                              ? l10n.mfaTurnOff
                              : l10n.mfaRegenerateSubmit,
                          variant: disabling
                              ? NovaButtonVariant.destructive
                              : NovaButtonVariant.primary,
                          isLoading: isSubmitting,
                          onPressed: _submit,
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
