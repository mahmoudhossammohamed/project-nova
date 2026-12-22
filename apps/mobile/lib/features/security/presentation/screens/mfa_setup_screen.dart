import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/form_validators.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/form_submission.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/security/data/security_repository.dart';
import 'package:nova_app/features/security/domain/security_models.dart';
import 'package:nova_app/features/security/presentation/security_providers.dart';
import 'package:nova_app/features/security/presentation/widgets/recovery_codes_view.dart';

/// Authenticator enrolment: shows the setup key (there is no QR renderer in
/// the app, so the key is entered manually), asks for the first code, then
/// shows the recovery codes exactly once.
///
/// While the recovery codes are on screen the screen cannot be left by
/// accident (back is blocked until the user confirms they saved them), and
/// the codes are dropped from memory afterwards.
class MfaSetupScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const MfaSetupScreen({super.key});

  @override
  ConsumerState<MfaSetupScreen> createState() => _MfaSetupScreenState();
}

class _MfaSetupScreenState extends ConsumerState<MfaSetupScreen>
    with FormSubmission<MfaSetupScreen> {
  final _formKey = GlobalKey<FormState>();
  final _code = TextEditingController();

  MfaSetup? _setup;
  AppFailure? _loadFailure;
  List<String>? _recoveryCodes;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _setup = null;
      _loadFailure = null;
    });
    try {
      final setup = await ref.read(securityRepositoryProvider).beginMfaSetup();
      if (mounted) setState(() => _setup = setup);
    } on AppFailure catch (failure) {
      if (mounted) setState(() => _loadFailure = failure);
    }
  }

  Future<void> _copyKey() async {
    final setup = _setup;
    if (setup == null) return;
    await Clipboard.setData(ClipboardData(text: setup.secret));
    if (mounted) NovaSnack.success(context, context.l10n.mfaKeyCopied);
  }

  Future<void> _confirm() async {
    FocusScope.of(context).unfocus();
    if (!_formKey.currentState!.validate()) return;
    List<String>? codes;
    final ok = await submit(() async {
      codes = await ref
          .read(securityRepositoryProvider)
          .enableMfa(code: _code.text);
    });
    if (!mounted) return;
    if (!ok) {
      if (failure?.code == ApiErrorCode.mfaInvalid) _code.clear();
      return;
    }
    ref.invalidate(mfaStatusProvider);
    // Refresh the cached profile (`mfaEnabled`); the codes are shown either way.
    try {
      await ref.read(authControllerProvider.notifier).refreshMe();
    } on AppFailure {
      // Best effort.
    }
    if (!mounted) return;
    setState(() {
      _recoveryCodes = codes;
      _setup = null;
      _code.clear();
    });
  }

  void _finish() {
    setState(() => _recoveryCodes = null);
    context.pop();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final showingCodes = _recoveryCodes != null;
    return PopScope(
      canPop: !showingCodes,
      child: Scaffold(
        appBar: AppBar(
          title: Text(l10n.mfaSetupTitle),
          automaticallyImplyLeading: !showingCodes,
        ),
        body: SafeArea(
          child: MaxContentWidth(
            maxWidth: NovaSizes.maxFormWidth,
            child: _body(context),
          ),
        ),
      ),
    );
  }

  Widget _body(BuildContext context) {
    final l10n = context.l10n;
    final codes = _recoveryCodes;
    if (codes != null) {
      return ListView(
        padding: NovaSpacing.page,
        children: [RecoveryCodesView(codes: codes, onDone: _finish)],
      );
    }
    final loadFailure = _loadFailure;
    if (loadFailure != null) {
      return ErrorState(failure: loadFailure, onRetry: _load);
    }
    final setup = _setup;
    if (setup == null) return const NovaSkeletonList();

    return Form(
      key: _formKey,
      child: ListView(
        padding: NovaSpacing.page,
        children: [
          if (hasGeneralFailure) ...[
            NovaBanner.failure(context, failure!),
            const SizedBox(height: NovaSpacing.lg),
          ],
          Text(l10n.mfaSetupStepKey, style: context.text.bodyMedium),
          const SizedBox(height: NovaSpacing.md),
          Text(l10n.mfaSetupKeyLabel, style: context.text.labelLarge),
          const SizedBox(height: NovaSpacing.xs),
          // Base32 key: always left-to-right, even in Arabic.
          Directionality(
            textDirection: TextDirection.ltr,
            child: Align(
              alignment: AlignmentDirectional.centerStart,
              child: SelectableText(
                setup.groupedSecret,
                key: const ValueKey('mfa-setup-key'),
                style: context.text.titleMedium?.copyWith(
                  fontFeatures: const [FontFeature.tabularFigures()],
                  letterSpacing: 1.2,
                ),
              ),
            ),
          ),
          if (setup.accountName.isNotEmpty || setup.issuer.isNotEmpty) ...[
            const SizedBox(height: NovaSpacing.xs),
            Directionality(
              textDirection: TextDirection.ltr,
              child: Align(
                alignment: AlignmentDirectional.centerStart,
                child: Text(
                  l10n.mfaSetupAccount(setup.accountName, setup.issuer),
                  style: context.text.bodySmall,
                ),
              ),
            ),
          ],
          const SizedBox(height: NovaSpacing.md),
          NovaButton(
            label: l10n.mfaCopyKey,
            icon: Icons.copy_rounded,
            variant: NovaButtonVariant.secondary,
            onPressed: _copyKey,
          ),
          const SizedBox(height: NovaSpacing.xl),
          Text(l10n.mfaSetupStepCode, style: context.text.bodyMedium),
          const SizedBox(height: NovaSpacing.md),
          NovaTextField(
            controller: _code,
            label: l10n.mfaCodeLabel,
            enabled: !isSubmitting,
            forceLtr: true,
            keyboardType: TextInputType.number,
            textInputAction: TextInputAction.done,
            autofillHints: const [AutofillHints.oneTimeCode],
            maxLength: 6,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            errorText: serverError('code'),
            validator: FormValidators(l10n).sixDigitCode,
            onFieldSubmitted: (_) => _confirm(),
          ),
          const SizedBox(height: NovaSpacing.lg),
          NovaButton(
            label: l10n.mfaConfirmEnable,
            isLoading: isSubmitting,
            onPressed: _confirm,
          ),
        ],
      ),
    );
  }
}
