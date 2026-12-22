import 'package:cupertino_ui/cupertino_ui.dart'
    show CupertinoPageTransitionsBuilder;
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

// Each platform keeps its own page transition and back gesture, played at the
// app's pace (the defaults take 450–500 ms). Reduce motion shortens them to a
// frame or so.

/// Android's predictive-back transition.
class NovaAndroidPageTransitions extends PredictiveBackPageTransitionsBuilder {
  /// Creates the builder.
  const NovaAndroidPageTransitions();

  @override
  Duration get transitionDuration => NovaMotion.slow;
}

/// The iOS slide, with swipe back.
class NovaCupertinoPageTransitions extends CupertinoPageTransitionsBuilder {
  /// Creates the builder.
  const NovaCupertinoPageTransitions();

  @override
  Duration get transitionDuration => NovaMotion.slow;
}
