import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';

/// Converts any thrown object to an [AppFailure].
AppFailure asFailure(Object error) =>
    error is AppFailure ? error : UnknownFailure(cause: error);

/// Renders an [AsyncValue] with the standard skeleton / error+retry /
/// data triple.
class AsyncValueView<T> extends StatelessWidget {
  /// Creates the view.
  const AsyncValueView({
    required this.value,
    required this.data,
    required this.onRetry,
    super.key,
    this.skeleton,
    this.errorBuilder,
  });

  /// The value to render.
  final AsyncValue<T> value;

  /// Builds the loaded content.
  final Widget Function(T data) data;

  /// Retry handler for the error state.
  final VoidCallback onRetry;

  /// Custom error view for a failure; returning `null` uses the default.
  final Widget? Function(AppFailure failure)? errorBuilder;

  /// Loading placeholder; a centred skeleton list by default.
  final Widget? skeleton;

  @override
  Widget build(BuildContext context) => value.when(
    skipLoadingOnReload: true,
    loading: () => skeleton ?? const NovaSkeletonList(),
    error: (error, _) {
      final failure = asFailure(error);
      return errorBuilder?.call(failure) ??
          ErrorState(failure: failure, onRetry: onRetry);
    },
    data: data,
  );
}
