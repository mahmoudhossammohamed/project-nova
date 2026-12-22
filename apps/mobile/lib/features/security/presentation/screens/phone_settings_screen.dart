import 'dart:async';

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
import 'package:nova_app/core/utils/validators.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/security/data/security_repository.dart';
import 'package:nova_app/features/security/domain/security_models.dart';
import 'package:nova_app/features/security/presentation/security_providers.dart';
import 'package:nova_app/shared/widgets/reauth_fields.dart';

/// Phone verification: enter a number → receive an SMS code → confirm; once
/// verified the masked number is shown with the option to remove it (needs
/// the password).
///
/// When the server has no SMS provider (`404 FEATURE_DISABLED`) the feature
/// is flagged unavailable and the UI collapses to an explanation (the
/// security hub hides its entry).
class PhoneSettingsScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const PhoneSettingsScreen({super.key});

  @override
  ConsumerState<PhoneSettingsScreen> createState() =>
      _PhoneSettingsScreenState();
}

class _PhoneSettingsScreenState extends ConsumerState<PhoneSettingsScreen>
    with FormSubmission<PhoneSettingsScreen> {
  final _numberKey = GlobalKey<FormState>();
  final _codeKey = GlobalKey<FormState>();
  final _removeKey = GlobalKey<FormState>();
  final _phone = TextEditingController();
  final _code = TextEditingController();
  final _reauth = ReauthController();

  PhoneCodeRequest? _sent;
  String? _sentTo;
  bool _removing = false;
  Timer? _timer;
  int _resendIn = 0;

  @override
  void dispose() {
    _timer?.cancel();
    _phone.dispose();
    _code.dispose();
    _reauth.dispose();
    super.dispose();
  }

  void _startCooldown(Duration duration) {
    _timer?.cancel();
    setState(() => _resendIn = duration.inSeconds.clamp(1, 3600));
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) return;
      setState(() => _resendIn--);
      if (_resendIn <= 0) timer.cancel();
    });
  }

  /// Marks the feature unavailable when the server has no SMS provider.
  void _noteFailure(AppFailure? error) {
    if (error != null && error.code == ApiErrorCode.featureDisabled) {
      ref.read(phoneVerificationAvailableProvider.notifier).markUnavailable();
    }
  }

  /// Re-reads `/me` so `phoneVerified`/`phoneMasked` are current; `false`
  /// when that failed (the cached profile is then stale).
  Future<bool> _refreshProfile() async {
    try {
      await ref.read(authControllerProvider.notifier).refreshMe();
      return true;
    } on AppFailure {
      return false;
    }
  }

  Future<void> _sendCode() async {
    FocusScope.of(context).unfocus();
    final form = _sent == null ? _numberKey : null;
    if (form != null && !form.currentState!.validate()) return;
    final number = Validators.normalizePhone(
      _sent == null ? _phone.text : _sentTo!,
    );
    PhoneCodeRequest? sent;
    final ok = await submit(() async {
      sent = await ref
          .read(securityRepositoryProvider)
          .requestPhoneCode(phone: number);
    });
    if (!mounted) return;
    if (ok && sent != null) {
      setState(() {
        _sent = sent;
        _sentTo = number;
        _code.clear();
      });
      _startCooldown(Duration(seconds: sent!.resendAfterSeconds));
    } else {
      final error = failure;
      _noteFailure(error);
      if (error is RateLimitedFailure && _sent != null) {
        _startCooldown(error.retryAfter ?? const Duration(seconds: 60));
      }
    }
  }

  Future<void> _verify() async {
    FocusScope.of(context).unfocus();
    if (!_codeKey.currentState!.validate()) return;
    final ok = await submit(
      () => ref.read(securityRepositoryProvider).verifyPhone(code: _code.text),
    );
    if (!mounted) return;
    if (!ok) {
      _noteFailure(failure);
      return;
    }
    final refreshed = await _refreshProfile();
    if (!mounted) return;
    NovaSnack.success(context, context.l10n.phoneVerifiedDone);
    _timer?.cancel();
    if (!refreshed) {
      // Without a fresh profile this screen cannot show the verified state.
      context.pop();
      return;
    }
    setState(() {
      _sent = null;
      _sentTo = null;
      _code.clear();
      _phone.clear();
    });
  }

  void _changeNumber() {
    _timer?.cancel();
    setFailure(null);
    setState(() {
      _sent = null;
      _sentTo = null;
      _resendIn = 0;
      _code.clear();
    });
  }

  Future<void> _remove() async {
    FocusScope.of(context).unfocus();
    if (!_removeKey.currentState!.validate()) return;
    final password = _reauth.toReauth().password;
    final ok = await submit(
      () =>
          ref.read(securityRepositoryProvider).removePhone(password: password),
    );
    if (!mounted || !ok) return;
    final refreshed = await _refreshProfile();
    if (!mounted) return;
    NovaSnack.success(context, context.l10n.phoneRemoved);
    _reauth.password.clear();
    if (!refreshed) {
      context.pop();
      return;
    }
    setState(() => _removing = false);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final available = ref.watch(phoneVerificationAvailableProvider);
    final user = ref.watch(currentUserProvider);
    final verified = user?.phoneVerified ?? false;

    final Widget body;
    if (!available && !verified) {
      body = EmptyState(
        icon: Icons.sms_failed_outlined,
        title: l10n.phoneUnavailable,
      );
    } else if (verified) {
      body = _verifiedView(context, user?.phoneMasked);
    } else if (_sent == null) {
      body = _numberView(context);
    } else {
      body = _codeView(context);
    }

    return Scaffold(
      appBar: AppBar(title: Text(l10n.phoneTitle)),
      body: SafeArea(
        child: MaxContentWidth(maxWidth: NovaSizes.maxFormWidth, child: body),
      ),
    );
  }

  Widget _verifiedView(BuildContext context, String? masked) {
    final l10n = context.l10n;
    return ListView(
      padding: NovaSpacing.page,
      children: [
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: Icon(Icons.verified_rounded, color: context.nova.verified),
          title: Text(l10n.phoneVerifiedStatus),
          subtitle: masked == null
              ? null
              : Directionality(
                  textDirection: TextDirection.ltr,
                  child: Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: Text(masked, key: const ValueKey('phone-masked')),
                  ),
                ),
        ),
        const SizedBox(height: NovaSpacing.lg),
        if (!_removing)
          NovaButton(
            label: l10n.phoneRemove,
            variant: NovaButtonVariant.destructive,
            onPressed: () => setState(() => _removing = true),
          )
        else
          Form(
            key: _removeKey,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(l10n.phoneRemoveBody, style: context.text.bodyMedium),
                const SizedBox(height: NovaSpacing.md),
                if (hasGeneralFailure) ...[
                  NovaBanner.failure(context, failure!),
                  const SizedBox(height: NovaSpacing.md),
                ],
                ReauthFields(
                  controller: _reauth,
                  enabled: !isSubmitting,
                  passwordError: serverError('password'),
                  onSubmit: _remove,
                ),
                const SizedBox(height: NovaSpacing.md),
                NovaButton(
                  label: l10n.phoneRemove,
                  variant: NovaButtonVariant.destructive,
                  isLoading: isSubmitting,
                  onPressed: _remove,
                ),
                const SizedBox(height: NovaSpacing.sm),
                NovaButton(
                  label: l10n.commonCancel,
                  variant: NovaButtonVariant.ghost,
                  onPressed: isSubmitting
                      ? null
                      : () {
                          setFailure(null);
                          setState(() => _removing = false);
                        },
                ),
              ],
            ),
          ),
      ],
    );
  }

  Widget _numberView(BuildContext context) {
    final l10n = context.l10n;
    return Form(
      key: _numberKey,
      child: ListView(
        padding: NovaSpacing.page,
        children: [
          Text(l10n.phoneIntro, style: context.text.bodyMedium),
          const SizedBox(height: NovaSpacing.lg),
          if (hasGeneralFailure) ...[
            NovaBanner.failure(context, failure!),
            const SizedBox(height: NovaSpacing.lg),
          ],
          NovaTextField(
            controller: _phone,
            label: l10n.phoneNumberLabel,
            helper: l10n.phoneNumberHelper,
            hint: '+201001234567',
            enabled: !isSubmitting,
            forceLtr: true,
            keyboardType: TextInputType.phone,
            textInputAction: TextInputAction.done,
            autofillHints: const [AutofillHints.telephoneNumber],
            errorText: serverError('phone'),
            validator: FormValidators(l10n).phone,
            onFieldSubmitted: (_) => _sendCode(),
          ),
          const SizedBox(height: NovaSpacing.lg),
          NovaButton(
            label: l10n.phoneSendCode,
            isLoading: isSubmitting,
            onPressed: _sendCode,
          ),
        ],
      ),
    );
  }

  Widget _codeView(BuildContext context) {
    final l10n = context.l10n;
    final sent = _sent!;
    final minutes = (sent.expiresInSeconds / 60).ceil().clamp(1, 1440);
    return Form(
      key: _codeKey,
      child: ListView(
        padding: NovaSpacing.page,
        children: [
          Text(
            l10n.phoneCodeSent(_sentTo ?? '', minutes),
            style: context.text.bodyMedium,
          ),
          const SizedBox(height: NovaSpacing.lg),
          if (hasGeneralFailure) ...[
            NovaBanner.failure(context, failure!),
            const SizedBox(height: NovaSpacing.lg),
          ],
          NovaTextField(
            controller: _code,
            label: l10n.phoneCodeLabel,
            enabled: !isSubmitting,
            forceLtr: true,
            autofocus: true,
            keyboardType: TextInputType.number,
            textInputAction: TextInputAction.done,
            autofillHints: const [AutofillHints.oneTimeCode],
            maxLength: 6,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            errorText: serverError('code'),
            validator: FormValidators(l10n).sixDigitCode,
            onFieldSubmitted: (_) => _verify(),
          ),
          const SizedBox(height: NovaSpacing.lg),
          NovaButton(
            label: l10n.phoneVerifySubmit,
            isLoading: isSubmitting,
            onPressed: _verify,
          ),
          const SizedBox(height: NovaSpacing.sm),
          NovaButton(
            label: _resendIn > 0
                ? l10n.verifyResendIn(_resendIn)
                : l10n.phoneSendCode,
            variant: NovaButtonVariant.secondary,
            onPressed: _resendIn > 0 || isSubmitting ? null : _sendCode,
          ),
          const SizedBox(height: NovaSpacing.sm),
          NovaButton(
            label: l10n.phoneChangeNumber,
            variant: NovaButtonVariant.ghost,
            onPressed: isSubmitting ? null : _changeNumber,
          ),
        ],
      ),
    );
  }
}
