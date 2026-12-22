import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/shared/models/report_reason.dart';

/// Localised name of a [ReportReason].
String reportReasonLabel(AppLocalizations l10n, ReportReason reason) =>
    switch (reason) {
      ReportReason.spam => l10n.reportReasonSpam,
      ReportReason.harassment => l10n.reportReasonHarassment,
      ReportReason.hateSpeech => l10n.reportReasonHateSpeech,
      ReportReason.violence => l10n.reportReasonViolence,
      ReportReason.nudityOrSexual => l10n.reportReasonNudity,
      ReportReason.misinformation => l10n.reportReasonMisinformation,
      ReportReason.copyright => l10n.reportReasonCopyright,
      ReportReason.selfHarm => l10n.reportReasonSelfHarm,
      ReportReason.impersonation => l10n.reportReasonImpersonation,
      ReportReason.other => l10n.reportReasonOther,
    };

/// Sends a report; returns the failure (shown inside the sheet) or `null`.
typedef ReportSubmit = Future<AppFailure?> Function(
  ReportReason reason,
  String? details,
);

/// Opens the report sheet (reason list + optional details). Resolves to
/// `true` once the report was accepted. Used for videos and comments; other
/// features can reuse it with their own [onSubmit].
Future<bool> showReportSheet(
  BuildContext context, {
  required String title,
  required ReportSubmit onSubmit,
}) async {
  final sent = await showNovaBottomSheet<bool>(
    context: context,
    builder: (_) => ReportSheet(title: title, onSubmit: onSubmit),
  );
  return sent ?? false;
}

/// Content of the report sheet.
class ReportSheet extends StatefulWidget {
  /// Creates the sheet.
  const ReportSheet({required this.title, required this.onSubmit, super.key});

  /// Heading ("Report video").
  final String title;

  /// Sends the report.
  final ReportSubmit onSubmit;

  @override
  State<ReportSheet> createState() => _ReportSheetState();
}

class _ReportSheetState extends State<ReportSheet> {
  static const int _detailsLimit = 500;

  final _details = TextEditingController();
  ReportReason? _reason;
  bool _sending = false;
  AppFailure? _failure;

  @override
  void dispose() {
    _details.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final reason = _reason;
    if (reason == null || _sending) return;
    setState(() {
      _sending = true;
      _failure = null;
    });
    final failure = await widget.onSubmit(reason, _details.text);
    if (!mounted) return;
    if (failure == null) {
      Navigator.of(context).pop(true);
    } else {
      setState(() {
        _sending = false;
        _failure = failure;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsetsDirectional.fromSTEB(
          NovaSpacing.lg,
          NovaSpacing.sm,
          NovaSpacing.lg,
          NovaSpacing.lg,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Semantics(
              header: true,
              child: Text(widget.title, style: context.text.titleLarge),
            ),
            const SizedBox(height: NovaSpacing.xs),
            Text(
              l10n.reportSubtitle,
              style: context.text.bodyMedium?.copyWith(
                color: context.colors.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: NovaSpacing.sm),
            for (final reason in ReportReason.values)
              _ReasonTile(
                label: reportReasonLabel(l10n, reason),
                selected: _reason == reason,
                onTap: _sending ? null : () => setState(() => _reason = reason),
              ),
            const SizedBox(height: NovaSpacing.md),
            NovaTextField(
              label: l10n.reportDetailsLabel,
              controller: _details,
              maxLines: 3,
              maxLength: _detailsLimit,
              enabled: !_sending,
              textInputAction: TextInputAction.done,
            ),
            if (_failure != null) ...[
              const SizedBox(height: NovaSpacing.sm),
              NovaBanner.failure(context, _failure!),
            ],
            const SizedBox(height: NovaSpacing.md),
            NovaButton(
              label: l10n.reportSubmit,
              isLoading: _sending,
              onPressed: _reason == null ? null : _submit,
            ),
          ],
        ),
      ),
    );
  }
}

class _ReasonTile extends StatelessWidget {
  const _ReasonTile({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = context.colors;
    return Semantics(
      button: true,
      selected: selected,
      inMutuallyExclusiveGroup: true,
      label: label,
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        onTap: onTap,
        borderRadius: NovaRadii.smAll,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: NovaSizes.minTapTarget),
          child: Padding(
            padding: const EdgeInsetsDirectional.symmetric(
              horizontal: NovaSpacing.sm,
            ),
            child: Row(
              children: [
                Expanded(child: Text(label, style: context.text.bodyLarge)),
                Icon(
                  selected
                      ? Icons.radio_button_checked_rounded
                      : Icons.radio_button_unchecked_rounded,
                  color: selected ? scheme.primary : scheme.outline,
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
