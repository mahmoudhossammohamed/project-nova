import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// The app's text input (a styled `TextFormField`).
///
/// * Floating [label] (always required – it is the accessibility label).
/// * [helper] under the field; [errorText] (e.g. a server-side field error)
///   wins over the [validator]'s result.
/// * [obscure] adds a show/hide toggle with localised tooltip and disables
///   autocorrect/suggestions.
/// * Directional by default: padding and icons use start/end, and text
///   follows the ambient `Directionality`. Credentials and emails are forced
///   LTR with [forceLtr] so `user@example.com` is never visually reordered.
///
/// ```dart
/// NovaTextField(
///   controller: _email,
///   label: context.l10n.authEmailLabel,
///   keyboardType: TextInputType.emailAddress,
///   autofillHints: const [AutofillHints.email],
///   validator: validators.email,
/// )
/// ```
class NovaTextField extends StatefulWidget {
  /// Creates a text field.
  const NovaTextField({
    required this.label,
    super.key,
    this.controller,
    this.focusNode,
    this.hint,
    this.helper,
    this.errorText,
    this.validator,
    this.onChanged,
    this.onFieldSubmitted,
    this.obscure = false,
    this.enabled = true,
    this.readOnly = false,
    this.autofocus = false,
    this.forceLtr = false,
    this.maxLength,
    this.maxLines = 1,
    this.keyboardType,
    this.textInputAction,
    this.textCapitalization = TextCapitalization.none,
    this.autofillHints,
    this.inputFormatters,
    this.autovalidateMode,
    this.prefixIcon,
    this.suffix,
    this.initialValue,
  });

  /// Floating label; also announced by screen readers.
  final String label;

  /// Controller (omit when using [initialValue]).
  final TextEditingController? controller;

  /// Focus node, e.g. to move focus on submit.
  final FocusNode? focusNode;

  /// Placeholder shown when empty and focused.
  final String? hint;

  /// Helper text under the field (hidden while an error is shown).
  final String? helper;

  /// Externally supplied error (server-side field error). Overrides the
  /// [validator] message.
  final String? errorText;

  /// Form validator; return a localised message or `null`.
  final FormFieldValidator<String>? validator;

  /// Called on every edit.
  final ValueChanged<String>? onChanged;

  /// Called when the keyboard action is pressed.
  final ValueChanged<String>? onFieldSubmitted;

  /// Hide the text (passwords) and show a visibility toggle.
  final bool obscure;

  /// Disables editing and dims the field.
  final bool enabled;

  /// Shows the value but prevents editing.
  final bool readOnly;

  /// Request focus on first build.
  final bool autofocus;

  /// Force left-to-right input (emails, usernames, passwords) even in RTL UIs.
  final bool forceLtr;

  /// Hard character limit (counter hidden).
  final int? maxLength;

  /// Maximum lines; set `null` for unlimited. Obscured fields are single-line.
  final int? maxLines;

  /// Keyboard type.
  final TextInputType? keyboardType;

  /// Keyboard action (next/done/…).
  final TextInputAction? textInputAction;

  /// Capitalisation behaviour.
  final TextCapitalization textCapitalization;

  /// Autofill hints (`AutofillHints.username`, `.password`, …).
  final Iterable<String>? autofillHints;

  /// Input formatters (e.g. lower-casing usernames).
  final List<TextInputFormatter>? inputFormatters;

  /// When to run [validator] automatically.
  final AutovalidateMode? autovalidateMode;

  /// Leading icon (flips in RTL).
  final Widget? prefixIcon;

  /// Trailing widget (e.g. an availability indicator). Ignored when
  /// [obscure] is set – the visibility toggle takes the slot.
  final Widget? suffix;

  /// Initial text when no [controller] is given.
  final String? initialValue;

  @override
  State<NovaTextField> createState() => _NovaTextFieldState();
}

class _NovaTextFieldState extends State<NovaTextField> {
  bool _hidden = true;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final obscured = widget.obscure && _hidden;

    final Widget? suffix = widget.obscure
        ? IconButton(
            tooltip: _hidden ? l10n.authShowPassword : l10n.authHidePassword,
            constraints: const BoxConstraints.tightFor(
              width: NovaSizes.minTapTarget,
              height: NovaSizes.minTapTarget,
            ),
            icon: Icon(
              _hidden
                  ? Icons.visibility_outlined
                  : Icons.visibility_off_outlined,
            ),
            onPressed: widget.enabled
                ? () => setState(() => _hidden = !_hidden)
                : null,
          )
        : widget.suffix;

    final alignRight =
        widget.forceLtr && Directionality.of(context) == TextDirection.rtl;

    return TextFormField(
      controller: widget.controller,
      initialValue: widget.controller == null ? widget.initialValue : null,
      focusNode: widget.focusNode,
      enabled: widget.enabled,
      readOnly: widget.readOnly,
      autofocus: widget.autofocus,
      obscureText: obscured,
      enableSuggestions: !widget.obscure,
      autocorrect: !widget.obscure,
      maxLength: widget.maxLength,
      maxLines: widget.obscure ? 1 : widget.maxLines,
      keyboardType: widget.keyboardType,
      textInputAction: widget.textInputAction,
      textCapitalization: widget.textCapitalization,
      autofillHints: widget.autofillHints,
      inputFormatters: widget.inputFormatters,
      autovalidateMode: widget.autovalidateMode,
      validator: widget.validator,
      onChanged: widget.onChanged,
      onFieldSubmitted: widget.onFieldSubmitted,
      textDirection: widget.forceLtr ? TextDirection.ltr : null,
      // An LTR editable inside an RTL form stays flush with the label.
      textAlign: alignRight ? TextAlign.right : TextAlign.start,
      decoration: InputDecoration(
        labelText: widget.label,
        hintText: widget.hint,
        helperText: widget.helper,
        errorText: widget.errorText,
        counterText: '',
        prefixIcon: widget.prefixIcon,
        suffixIcon: suffix,
      ),
    );
  }
}
