import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/form_validators.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/form_submission.dart';
import 'package:nova_app/core/utils/relative_time.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/auth/presentation/widgets/auth_scaffold.dart';

/// Account deletion (`POST /me/delete`): explains the grace period, requires
/// the password again and asks for a final confirmation.
///
/// On success the controller signs the user out locally; the router then
/// shows the login screen, which tells the user until when they can cancel
/// the deletion by signing in again.
class DeleteAccountScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const DeleteAccountScreen({super.key});

  @override
  ConsumerState<DeleteAccountScreen> createState() =>
      _DeleteAccountScreenState();
}

class _DeleteAccountScreenState extends ConsumerState<DeleteAccountScreen>
    with FormSubmission<DeleteAccountScreen> {
  final _formKey = GlobalKey<FormState>();
  final _password = TextEditingController();

  @override
  void dispose() {
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    if (!_formKey.currentState!.validate()) return;
    final l10n = context.l10n;
    final confirmed = await showNovaConfirmDialog(
      context: context,
      title: l10n.deleteAccountConfirmTitle,
      message: l10n.deleteAccountConfirmBody,
      confirmLabel: l10n.deleteAccountSubmit,
      destructive: true,
    );
    if (!confirmed || !mounted) return;

    // Capture before the sign-out tears this screen (and its context) down.
    final messenger = ScaffoldMessenger.maybeOf(context);
    DateTime? scheduledAt;
    final ok = await submit(() async {
      scheduledAt = await ref
          .read(authControllerProvider.notifier)
          .deleteAccount(password: _password.text);
    });
    if (ok && scheduledAt != null) {
      messenger?.showSnackBar(
        SnackBar(
          content: Text(
            l10n.deleteAccountScheduledBody(formatDate(l10n, scheduledAt!)),
          ),
          duration: const Duration(seconds: 8),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final points = [
      (Icons.visibility_off_outlined, l10n.deleteAccountPointHidden),
      (Icons.devices_other_outlined, l10n.deleteAccountPointSignedOut),
      (Icons.delete_forever_outlined, l10n.deleteAccountPointPermanent),
      (Icons.restore_outlined, l10n.deleteAccountPointCancel),
    ];

    return AuthScaffold(
      title: l10n.deleteAccountTitle,
      subtitle: l10n.deleteAccountIntro,
      showBack: true,
      showLogo: false,
      child: Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (icon, text) in points)
              Padding(
                padding: const EdgeInsets.only(bottom: NovaSpacing.md),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    ExcludeSemantics(
                      child: Icon(icon, color: context.colors.error, size: 22),
                    ),
                    const SizedBox(width: NovaSpacing.md),
                    Expanded(child: Text(text, style: context.text.bodyMedium)),
                  ],
                ),
              ),
            const SizedBox(height: NovaSpacing.md),
            if (hasGeneralFailure) ...[
              NovaBanner.failure(context, failure!),
              const SizedBox(height: NovaSpacing.lg),
            ],
            NovaTextField(
              controller: _password,
              label: l10n.deleteAccountPasswordLabel,
              enabled: !isSubmitting,
              forceLtr: true,
              obscure: true,
              textInputAction: TextInputAction.done,
              autofillHints: const [AutofillHints.password],
              errorText: serverError('password'),
              validator: FormValidators(l10n).required,
              onFieldSubmitted: (_) => _submit(),
            ),
            const SizedBox(height: NovaSpacing.xl),
            NovaButton(
              label: l10n.deleteAccountSubmit,
              variant: NovaButtonVariant.destructive,
              icon: Icons.delete_outline_rounded,
              isLoading: isSubmitting,
              onPressed: _submit,
            ),
          ],
        ),
      ),
    );
  }
}
