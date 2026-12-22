import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/features/auth/auth_providers.dart';

/// "Resend verification e-mail" button with a cooldown so the endpoint is not
/// hammered (the server rate-limits it too; a `429` starts the cooldown from
/// its `Retry-After`).
///
/// Used by the verify-email screen and by Settings.
class ResendVerificationButton extends ConsumerStatefulWidget {
  /// Creates the button.
  const ResendVerificationButton({
    super.key,
    this.variant = NovaButtonVariant.secondary,
    this.expand = true,
  });

  /// Visual weight.
  final NovaButtonVariant variant;

  /// Fill the available width.
  final bool expand;

  /// Default wait between two sends.
  static const cooldown = Duration(seconds: 60);

  @override
  ConsumerState<ResendVerificationButton> createState() =>
      _ResendVerificationButtonState();
}

class _ResendVerificationButtonState
    extends ConsumerState<ResendVerificationButton> {
  Timer? _timer;
  int _remaining = 0;
  bool _sending = false;

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _startCooldown(Duration duration) {
    _timer?.cancel();
    setState(() => _remaining = duration.inSeconds.clamp(1, 3600));
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) return;
      setState(() => _remaining--);
      if (_remaining <= 0) timer.cancel();
    });
  }

  Future<void> _send() async {
    setState(() => _sending = true);
    try {
      await ref.read(authRepositoryProvider).resendVerification();
      if (!mounted) return;
      NovaSnack.success(context, context.l10n.verifyResent);
      _startCooldown(ResendVerificationButton.cooldown);
    } on AppFailure catch (failure) {
      if (!mounted) return;
      NovaSnack.failure(context, failure);
      if (failure is RateLimitedFailure) {
        _startCooldown(failure.retryAfter ?? ResendVerificationButton.cooldown);
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final waiting = _remaining > 0;
    return NovaButton(
      label: waiting ? l10n.verifyResendIn(_remaining) : l10n.verifyResend,
      variant: widget.variant,
      expand: widget.expand,
      isLoading: _sending,
      icon: Icons.mark_email_unread_outlined,
      onPressed: waiting ? null : _send,
    );
  }
}
