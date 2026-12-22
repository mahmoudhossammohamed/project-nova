import 'dart:async';

import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/config/app_config.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/form_validators.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/external_link.dart';
import 'package:nova_app/core/utils/form_submission.dart';
import 'package:nova_app/core/utils/validators.dart';
import 'package:nova_app/features/auth/auth_providers.dart';
import 'package:nova_app/features/auth/domain/usecases/check_username_availability.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/auth/presentation/widgets/auth_scaffold.dart';
import 'package:nova_app/features/auth/presentation/widgets/password_strength_meter.dart';
import 'package:nova_app/features/runtime_config/runtime_config_providers.dart';

enum _UsernameStatus { idle, checking, available, unavailable, failed }

/// Account creation: email, username (with debounced availability check),
/// optional display name, password with a strength hint and the terms/privacy
/// consent. Server field errors are shown under the matching inputs.
class RegisterScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const RegisterScreen({super.key});

  /// How long typing must pause before availability is checked.
  static const usernameDebounce = Duration(milliseconds: 500);

  @override
  ConsumerState<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends ConsumerState<RegisterScreen>
    with FormSubmission<RegisterScreen> {
  final _formKey = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _username = TextEditingController();
  final _displayName = TextEditingController();
  final _password = TextEditingController();
  final _usernameFocus = FocusNode();
  final _displayNameFocus = FocusNode();
  final _passwordFocus = FocusNode();
  final _termsRecognizer = TapGestureRecognizer();
  final _privacyRecognizer = TapGestureRecognizer();

  Timer? _debounce;
  int _checkId = 0;
  _UsernameStatus _usernameStatus = _UsernameStatus.idle;
  bool _acceptedTerms = false;
  bool _termsError = false;

  @override
  void dispose() {
    _debounce?.cancel();
    _email.dispose();
    _username.dispose();
    _displayName.dispose();
    _password.dispose();
    _usernameFocus.dispose();
    _displayNameFocus.dispose();
    _passwordFocus.dispose();
    _termsRecognizer.dispose();
    _privacyRecognizer.dispose();
    super.dispose();
  }

  void _onUsernameChanged(String value) {
    _debounce?.cancel();
    _checkId++;
    final username = value.trim();
    if (username.isEmpty) {
      setState(() => _usernameStatus = _UsernameStatus.idle);
      return;
    }
    // Locally invalid names are reported by the validator; no request needed.
    setState(() => _usernameStatus = _UsernameStatus.idle);
    _debounce = Timer(RegisterScreen.usernameDebounce, () => _check(username));
  }

  Future<void> _check(String username) async {
    final id = ++_checkId;
    setState(() => _usernameStatus = _UsernameStatus.checking);
    _UsernameStatus status;
    try {
      final result = await ref.read(checkUsernameAvailabilityProvider)(
        username,
      );
      status = switch (result) {
        UsernameAvailable() => _UsernameStatus.available,
        UsernameUnavailable() => _UsernameStatus.unavailable,
        UsernameInvalid() => _UsernameStatus.idle,
      };
    } on AppFailure {
      status = _UsernameStatus.failed;
    }
    if (!mounted || id != _checkId) return;
    setState(() => _usernameStatus = status);
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    final valid = _formKey.currentState!.validate();
    setState(() => _termsError = !_acceptedTerms);
    if (!valid || !_acceptedTerms) return;
    if (_usernameStatus == _UsernameStatus.unavailable) return;
    await submit(
      () => ref
          .read(authControllerProvider.notifier)
          .register(
            email: _email.text,
            username: _username.text,
            password: _password.text,
            displayName: _displayName.text,
          ),
    );
  }

  /// A server error for [field], including conflict codes that map to a
  /// specific input (`EMAIL_TAKEN`, `USERNAME_TAKEN`).
  String? _fieldError(String field) {
    final l10n = context.l10n;
    final failure = this.failure;
    if (failure is ConflictFailure) {
      if (field == 'email' && failure.code == ApiErrorCode.emailTaken) {
        return l10n.failureEmailTaken;
      }
      if (field == 'username' && failure.code == ApiErrorCode.usernameTaken) {
        return l10n.failureUsernameTaken;
      }
    }
    return serverError(field);
  }

  bool get _showBanner {
    final failure = this.failure;
    if (failure == null) return false;
    if (failure is ConflictFailure &&
        (failure.code == ApiErrorCode.emailTaken ||
            failure.code == ApiErrorCode.usernameTaken)) {
      return false;
    }
    return hasGeneralFailure;
  }

  InlineSpan _termsText(BuildContext context, AppConfig config) {
    final l10n = context.l10n;
    final style = context.text.bodyMedium?.copyWith(
      color: context.colors.onSurfaceVariant,
    );
    final linkStyle = style?.copyWith(
      color: context.colors.primary,
      fontWeight: FontWeight.w700,
      decoration: TextDecoration.underline,
    );
    _termsRecognizer.onTap = () =>
        openExternalUrl(context, config.termsOfServiceUrl);
    _privacyRecognizer.onTap = () =>
        openExternalUrl(context, config.privacyPolicyUrl);

    // The ARB message is `I agree to the {terms} and the {privacy}.`; the
    // placeholders are replaced with sentinels so the translated word order
    // is preserved while the links remain tappable.
    const termsMark = '\uE000';
    const privacyMark = '\uE001';
    final template = l10n.registerAcceptTerms(termsMark, privacyMark);
    final spans = <InlineSpan>[];
    final pattern = RegExp('($termsMark|$privacyMark)');
    var cursor = 0;
    for (final match in pattern.allMatches(template)) {
      if (match.start > cursor) {
        spans.add(TextSpan(text: template.substring(cursor, match.start)));
      }
      final isTerms = match.group(0) == termsMark;
      spans.add(
        TextSpan(
          text: isTerms ? l10n.termsOfService : l10n.privacyPolicy,
          style: linkStyle,
          recognizer: isTerms ? _termsRecognizer : _privacyRecognizer,
        ),
      );
      cursor = match.end;
    }
    if (cursor < template.length) {
      spans.add(TextSpan(text: template.substring(cursor)));
    }
    return TextSpan(style: style, children: spans);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final validators = FormValidators(l10n);
    final config = ref.watch(appConfigProvider);
    final registrationOpen = ref.watch(featureFlagsProvider).registration;

    if (!registrationOpen) {
      return AuthScaffold(
        title: l10n.registerClosedTitle,
        subtitle: l10n.registerClosedBody,
        showBack: true,
        child: NovaButton(
          label: l10n.backToLogin,
          variant: NovaButtonVariant.secondary,
          onPressed: () =>
              context.canPop() ? context.pop() : context.go(AppRoutes.login),
        ),
      );
    }

    return AuthScaffold(
      title: l10n.registerTitle,
      subtitle: l10n.registerSubtitle,
      showBack: true,
      footer: AuthSwitchPrompt(
        prompt: l10n.registerHaveAccount,
        actionLabel: l10n.loginSubmit,
        onAction: () =>
            context.canPop() ? context.pop() : context.go(AppRoutes.login),
      ),
      child: AutofillGroup(
        child: Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_showBanner) ...[
                NovaBanner.failure(context, failure!),
                const SizedBox(height: NovaSpacing.lg),
              ],
              NovaTextField(
                controller: _email,
                label: l10n.authEmailLabel,
                enabled: !isSubmitting,
                forceLtr: true,
                keyboardType: TextInputType.emailAddress,
                textInputAction: TextInputAction.next,
                autofillHints: const [AutofillHints.email],
                errorText: _fieldError('email'),
                validator: validators.email,
                onFieldSubmitted: (_) => _usernameFocus.requestFocus(),
              ),
              const SizedBox(height: NovaSpacing.lg),
              NovaTextField(
                controller: _username,
                focusNode: _usernameFocus,
                label: l10n.authUsernameLabel,
                helper: l10n.registerUsernameHelper,
                enabled: !isSubmitting,
                forceLtr: true,
                maxLength: Validators.usernameMaxLength,
                keyboardType: TextInputType.text,
                textInputAction: TextInputAction.next,
                autofillHints: const [AutofillHints.newUsername],
                inputFormatters: [
                  FilteringTextInputFormatter.deny(RegExp(r'\s')),
                  TextInputFormatter.withFunction(
                    (old, value) =>
                        value.copyWith(text: value.text.toLowerCase()),
                  ),
                ],
                prefixIcon: const Icon(Icons.alternate_email_rounded),
                errorText: _fieldError('username'),
                validator: validators.username,
                onChanged: _onUsernameChanged,
                onFieldSubmitted: (_) => _displayNameFocus.requestFocus(),
              ),
              _UsernameStatusLine(
                status: _usernameStatus,
                username: _username.text.trim(),
              ),
              const SizedBox(height: NovaSpacing.lg),
              NovaTextField(
                controller: _displayName,
                focusNode: _displayNameFocus,
                label:
                    '${l10n.registerDisplayNameLabel} (${l10n.commonOptional})',
                enabled: !isSubmitting,
                textCapitalization: TextCapitalization.words,
                textInputAction: TextInputAction.next,
                autofillHints: const [AutofillHints.name],
                errorText: _fieldError('displayName'),
                validator: validators.displayName,
                onFieldSubmitted: (_) => _passwordFocus.requestFocus(),
              ),
              const SizedBox(height: NovaSpacing.lg),
              NovaTextField(
                controller: _password,
                focusNode: _passwordFocus,
                label: l10n.authPasswordLabel,
                helper: l10n.registerPasswordHint,
                enabled: !isSubmitting,
                forceLtr: true,
                obscure: true,
                textInputAction: TextInputAction.done,
                autofillHints: const [AutofillHints.newPassword],
                errorText: _fieldError('password'),
                validator: validators.password,
                onChanged: (_) => setState(() {}),
                onFieldSubmitted: (_) => _submit(),
              ),
              PasswordStrengthMeter(password: _password.text),
              const SizedBox(height: NovaSpacing.lg),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Checkbox(
                    value: _acceptedTerms,
                    semanticLabel: l10n.registerAcceptTerms(
                      l10n.termsOfService,
                      l10n.privacyPolicy,
                    ),
                    onChanged: isSubmitting
                        ? null
                        : (value) => setState(() {
                            _acceptedTerms = value ?? false;
                            if (_acceptedTerms) _termsError = false;
                          }),
                  ),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.only(top: NovaSpacing.md),
                      child: Text.rich(_termsText(context, config)),
                    ),
                  ),
                ],
              ),
              if (_termsError)
                Padding(
                  padding: const EdgeInsetsDirectional.only(
                    start: NovaSpacing.sm,
                    top: NovaSpacing.xs,
                  ),
                  child: Semantics(
                    liveRegion: true,
                    child: Text(
                      l10n.registerAcceptTermsRequired,
                      style: context.text.bodySmall?.copyWith(
                        color: context.colors.error,
                      ),
                    ),
                  ),
                ),
              const SizedBox(height: NovaSpacing.xl),
              NovaButton(
                label: l10n.registerSubmit,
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

/// Live status under the username field (checking / available / taken).
class _UsernameStatusLine extends StatelessWidget {
  const _UsernameStatusLine({required this.status, required this.username});

  final _UsernameStatus status;
  final String username;

  @override
  Widget build(BuildContext context) {
    if (status == _UsernameStatus.idle) return const SizedBox.shrink();
    final l10n = context.l10n;
    final scheme = context.colors;
    final (icon, color, text) = switch (status) {
      _UsernameStatus.checking => (
        Icons.hourglass_top_rounded,
        scheme.onSurfaceVariant,
        l10n.usernameChecking,
      ),
      _UsernameStatus.available => (
        Icons.check_circle_rounded,
        context.nova.success,
        l10n.usernameAvailable(username),
      ),
      _UsernameStatus.unavailable => (
        Icons.cancel_rounded,
        scheme.error,
        l10n.usernameUnavailable(username),
      ),
      _UsernameStatus.failed => (
        Icons.info_outline_rounded,
        scheme.onSurfaceVariant,
        l10n.usernameCheckFailed,
      ),
      _UsernameStatus.idle => (Icons.circle, scheme.onSurface, ''),
    };
    return Semantics(
      liveRegion: true,
      container: true,
      child: Padding(
        padding: const EdgeInsets.only(top: NovaSpacing.xs),
        child: Row(
          children: [
            Icon(icon, size: 16, color: color),
            const SizedBox(width: NovaSpacing.xs),
            Expanded(
              child: Text(
                text,
                style: context.text.bodySmall?.copyWith(
                  color: status == _UsernameStatus.available
                      ? scheme.onSurface
                      : color,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
