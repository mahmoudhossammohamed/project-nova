import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Edits a list of short strings (skills, interests): a text field with an
/// "Add" button and removable chips. Duplicates (case-insensitive) and
/// values past [maxItems] are ignored.
class TagsField extends StatefulWidget {
  /// Creates the field.
  const TagsField({
    required this.label,
    required this.values,
    required this.onChanged,
    super.key,
    this.maxItems = 30,
    this.maxLength = 40,
  });

  /// Field label.
  final String label;

  /// Current values.
  final List<String> values;

  /// Called with the new list after every add/remove.
  final ValueChanged<List<String>> onChanged;

  /// Maximum number of entries.
  final int maxItems;

  /// Maximum length of one entry.
  final int maxLength;

  @override
  State<TagsField> createState() => _TagsFieldState();
}

class _TagsFieldState extends State<TagsField> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _add() {
    final value = _controller.text.trim();
    if (value.isEmpty) return;
    final exists = widget.values.any(
      (v) => v.toLowerCase() == value.toLowerCase(),
    );
    if (!exists && widget.values.length < widget.maxItems) {
      widget.onChanged([...widget.values, value]);
    }
    _controller.clear();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final full = widget.values.length >= widget.maxItems;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: NovaTextField(
                label: widget.label,
                controller: _controller,
                enabled: !full,
                maxLength: widget.maxLength,
                helper: full ? l10n.tagsLimitReached(widget.maxItems) : null,
                textInputAction: TextInputAction.done,
                onFieldSubmitted: (_) => _add(),
              ),
            ),
            const SizedBox(width: NovaSpacing.sm),
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: IconButton.filledTonal(
                tooltip: l10n.tagsAdd(widget.label),
                icon: const Icon(Icons.add_rounded),
                onPressed: full ? null : _add,
              ),
            ),
          ],
        ),
        if (widget.values.isNotEmpty)
          Wrap(
            spacing: NovaSpacing.sm,
            runSpacing: NovaSpacing.xs,
            children: [
              for (final value in widget.values)
                InputChip(
                  label: Text(value),
                  deleteButtonTooltipMessage: l10n.tagsRemove(value),
                  onDeleted: () => widget.onChanged([
                    for (final v in widget.values)
                      if (v != value) v,
                  ]),
                ),
            ],
          ),
      ],
    );
  }
}
