import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/failure_messages.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/routing/routes.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/auth/auth_providers.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/auth/presentation/widgets/auth_scaffold.dart';
import 'package:nova_app/features/auth/presentation/widgets/resend_verification_button.dart';

enum _VerifyStatus { idle, verifying, success, failed }

/// Two modes in one route:
///
/// * `/verify-email?token=…` (deep link from the e-mail): confirms the
///   address right away, then offers to continue.
/// * `/verify-email` (opened from the banner/settings): explains what to do
///   and lets a signed-in user resend the mail (with cooldown).
class VerifyEmailScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const VerifyEmailScreen({super.key, this.token, this.from});

  /// Verification token from the link, if any.
  final String? token;

  /// Internal location "Continue" leads to for a signed-in user (set by the
  /// router when it sends a read-only unverified account here after sign-in).
  final String? from;

  @override
  ConsumerState<VerifyEmailScreen> createState() => _VerifyEmailScreenState();
}

class _VerifyEmailScreenState extends ConsumerState<VerifyEmailScreen> {
  late _VerifyStatus _status;
  AppFailure? _failure;

  bool get _hasToken => widget.token != null && widget.token!.isNotEmpty;

  @override
  void initState() {
    super.initState();
    _status = _hasToken ? _VerifyStatus.verifying : _VerifyStatus.idle;
    if (_hasToken) unawaited(_verify());
  }

  @override
  void didUpdateWidget(VerifyEmailScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.token != widget.token && _hasToken) {
      setState(() => _status = _VerifyStatus.verifying);
      unawaited(_verify());
    }
  }

  Future<void> _verify() async {
    if (_status != _VerifyStatus.verifying) {
      setState(() {
        _status = _VerifyStatus.verifying;
        _failure = null;
      });
    }
    try {
      await ref.read(authRepositoryProvider).verifyEmail(token: widget.token!);
      if (!mounted) return;
      setState(() => _status = _VerifyStatus.success);
      // Refresh the cached profile so banners disappear; best effort.
      if (ref.read(currentUserProvider) != null) {
        unawaited(
          ref
              .read(authControllerProvider.notifier)
              .refreshMe()
              .catchError((Object _) {}),
        );
      }
    } on AppFailure catch (failure) {
      if (!mounted) return;
      setState(() {
        _status = _VerifyStatus.failed;
        _failure = failure;
      });
    }
  }

  void _continue() {
    final signedIn = ref.read(currentUserProvider) != null;
    final from = widget.from;
    context.go(
      !signedIn
          ? AppRoutes.login
          : AppRoutes.isSafeInternalLocation(from)
          ? from!
          : AppRoutes.home,
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final user = ref.watch(currentUserProvider);

    switch (_status) {
      case _VerifyStatus.verifying:
        return AuthScaffold(
          title: l10n.verifyInProgress,
          child: Center(
            child: Semantics(
              label: l10n.commonLoading,
              child: const CircularProgressIndicator(),
            ),
          ),
        );
      case _VerifyStatus.success:
        return AuthScaffold(
          title: l10n.verifySuccessTitle,
          subtitle: l10n.verifySuccessBody,
          child: NovaButton(label: l10n.commonContinue, onPressed: _continue),
        );
      case _VerifyStatus.failed:
        final failure = _failure!;
        return AuthScaffold(
          title: l10n.verifyFailedTitle,
          subtitle: failure.localizedMessage(l10n),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (failure.isTransient)
                NovaButton(label: l10n.commonRetry, onPressed: _verify)
              else if (user != null && !user.emailVerified)
                const ResendVerificationButton(),
              const SizedBox(height: NovaSpacing.sm),
              NovaButton(
                label: user == null ? l10n.backToLogin : l10n.commonContinue,
                variant: NovaButtonVariant.ghost,
                onPressed: _continue,
              ),
            ],
          ),
        );
      case _VerifyStatus.idle:
        return AuthScaffold(
          title: l10n.verifyTitle,
          subtitle: user == null
              ? l10n.verifyBodyNoEmail
              : l10n.verifyBody(user.email),
          showBack: true,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (user != null && !user.emailVerified)
                const ResendVerificationButton(),
              if (user != null && user.emailVerified)
                NovaBanner(
                  kind: NovaBannerKind.success,
                  message: l10n.verifySuccessBody,
                ),
              const SizedBox(height: NovaSpacing.sm),
              NovaButton(
                label: user == null ? l10n.backToLogin : l10n.commonContinue,
                variant: NovaButtonVariant.ghost,
                onPressed: _continue,
              ),
            ],
          ),
        );
    }
  }
}
