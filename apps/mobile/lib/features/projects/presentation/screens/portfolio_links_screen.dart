import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/core/utils/form_submission.dart';
import 'package:nova_app/features/projects/presentation/projects_providers.dart';
import 'package:nova_app/shared/forms/field_rules.dart';
import 'package:nova_app/shared/models/project_models.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';

/// Own portfolio links: add, edit, delete.
class PortfolioLinksScreen extends ConsumerWidget {
  /// Creates the screen.
  const PortfolioLinksScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final links = ref.watch(portfolioLinksProvider);
    return Scaffold(
      appBar: AppBar(title: Text(l10n.portfolioManage)),
      floatingActionButton: FloatingActionButton.extended(
        icon: const Icon(Icons.add_rounded),
        label: Text(l10n.portfolioAddLink),
        onPressed: () => _edit(context, ref, null),
      ),
      body: SafeArea(
        child: MaxContentWidth(
          child: AsyncValueView<List<PortfolioLink>>(
            value: links,
            onRetry: () => ref.invalidate(portfolioLinksProvider),
            data: (items) => items.isEmpty
                ? EmptyState(
                    icon: Icons.link_rounded,
                    title: l10n.profileNoPortfolioOwn,
                  )
                : ListView(
                    padding: const EdgeInsets.only(bottom: 96),
                    children: [
                      for (final link in items)
                        ListTile(
                          leading: const Icon(Icons.link_rounded),
                          title: Text(link.title),
                          subtitle: Directionality(
                            textDirection: TextDirection.ltr,
                            child: Align(
                              alignment: AlignmentDirectional.centerStart,
                              child: Text(
                                link.url,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ),
                          onTap: () => _edit(context, ref, link),
                          trailing: IconButton(
                            tooltip: l10n.commonDelete,
                            icon: const Icon(Icons.delete_outline_rounded),
                            onPressed: () async {
                              try {
                                await ref
                                    .read(portfolioLinksProvider.notifier)
                                    .remove(link);
                              } on AppFailure catch (f) {
                                if (context.mounted) {
                                  NovaSnack.failure(context, f);
                                }
                              }
                            },
                          ),
                        ),
                    ],
                  ),
          ),
        ),
      ),
    );
  }

  Future<void> _edit(
    BuildContext context,
    WidgetRef ref,
    PortfolioLink? link,
  ) => showNovaBottomSheet<void>(
    context: context,
    builder: (_) => _LinkSheet(link: link),
  );
}

class _LinkSheet extends ConsumerStatefulWidget {
  const _LinkSheet({this.link});

  final PortfolioLink? link;

  @override
  ConsumerState<_LinkSheet> createState() => _LinkSheetState();
}

class _LinkSheetState extends ConsumerState<_LinkSheet>
    with FormSubmission<_LinkSheet> {
  final _key = GlobalKey<FormState>();
  late final _title = TextEditingController(text: widget.link?.title);
  late final _url = TextEditingController(text: widget.link?.url);

  @override
  void dispose() {
    _title.dispose();
    _url.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_key.currentState!.validate()) return;
    final ok = await submit(
      () => ref
          .read(portfolioLinksProvider.notifier)
          .save(
            existing: widget.link,
            title: _title.text.trim(),
            url: _url.text.trim(),
          ),
    );
    if (ok && mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        NovaSpacing.lg,
        NovaSpacing.lg,
        NovaSpacing.lg,
        NovaSpacing.lg + MediaQuery.viewInsetsOf(context).bottom,
      ),
      child: Form(
        key: _key,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (hasGeneralFailure) NovaBanner.failure(context, failure!),
            NovaTextField(
              label: l10n.fieldTitle,
              controller: _title,
              maxLength: 80,
              validator: (s) => FieldRules.requiredText(l10n, s),
              errorText: serverError('title'),
            ),
            NovaTextField(
              label: l10n.fieldUrl,
              controller: _url,
              forceLtr: true,
              keyboardType: TextInputType.url,
              validator: (s) =>
                  FieldRules.requiredText(l10n, s) ??
                  FieldRules.httpsUrl(l10n, s),
              errorText: serverError('url'),
            ),
            const SizedBox(height: NovaSpacing.md),
            NovaButton(
              label: l10n.commonSave,
              isLoading: isSubmitting,
              onPressed: _save,
            ),
          ],
        ),
      ),
    );
  }
}
