import 'package:flutter/widgets.dart';
import 'package:nova_app/core/errors/app_failure.dart';

/// Submit-state boilerplate for form screens.
///
/// Mix into the `State` of a form screen, wrap the API call in [submit] and
/// bind the getters to the UI:
///
/// ```dart
/// class _LoginScreenState extends ConsumerState<LoginScreen>
///     with FormSubmission<LoginScreen> {
///   Future<void> _onSubmit() async {
///     if (!_formKey.currentState!.validate()) return;
///     await submit(() => ref.read(authControllerProvider.notifier).login(...));
///   }
///   // NovaButton(isLoading: isSubmitting, onPressed: _onSubmit)
///   // NovaTextField(errorText: serverError('email'))
///   // if (failure != null) ErrorBanner(...)
/// }
/// ```
///
/// [submit] ignores re-entrant calls (double taps) and never touches the
/// state after the widget was disposed.
mixin FormSubmission<T extends StatefulWidget> on State<T> {
  bool _submitting = false;
  AppFailure? _failure;

  /// An attempt is in flight (disable inputs, show a spinner).
  bool get isSubmitting => _submitting;

  /// The last failure, cleared when the next attempt starts.
  AppFailure? get failure => _failure;

  /// Server-side message for [field] (a `ValidationFailure.fieldErrors` key),
  /// shown under the matching input.
  String? serverError(String field) {
    final failure = _failure;
    return failure is ValidationFailure ? failure.errorFor(field) : null;
  }

  /// `true` when [failure] should be shown in a general banner: it is set
  /// and does not carry field errors that are displayed next to the inputs.
  bool get hasGeneralFailure {
    final failure = _failure;
    if (failure == null) return false;
    return failure is! ValidationFailure || failure.fieldErrors.isEmpty;
  }

  /// Sets a failure manually (e.g. mapped from an error code to a field).
  void setFailure(AppFailure? value) {
    if (mounted) setState(() => _failure = value);
  }

  /// Runs [action]; returns `true` on success. An [AppFailure] is captured
  /// in [failure]; other exceptions propagate (they are bugs).
  Future<bool> submit(Future<void> Function() action) async {
    if (_submitting) return false;
    setState(() {
      _submitting = true;
      _failure = null;
    });
    try {
      await action();
      return true;
    } on AppFailure catch (error) {
      if (mounted) setState(() => _failure = error);
      return false;
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }
}
