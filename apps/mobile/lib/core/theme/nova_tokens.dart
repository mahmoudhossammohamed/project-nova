import 'package:material_ui/material_ui.dart';

/// Layout & shape tokens. Never hard-code numbers in widgets – use these.

/// 4-pt spacing scale.
abstract final class NovaSpacing {
  /// 2
  static const double xxs = 2;

  /// 4
  static const double xs = 4;

  /// 8
  static const double sm = 8;

  /// 12
  static const double md = 12;

  /// 16 – default screen/content padding.
  static const double lg = 16;

  /// 20
  static const double xl = 20;

  /// 24
  static const double xxl = 24;

  /// 32
  static const double xxxl = 32;

  /// 48
  static const double huge = 48;

  /// Default horizontal page padding.
  static const EdgeInsetsDirectional page = EdgeInsetsDirectional.symmetric(
    horizontal: lg,
  );
}

/// Corner radii.
abstract final class NovaRadii {
  /// 6 – tags, small badges.
  static const double xs = 6;

  /// 10 – inputs, buttons.
  static const double sm = 10;

  /// 14 – cards.
  static const double md = 14;

  /// 20 – sheets, dialogs.
  static const double lg = 20;

  /// 28 – large surfaces.
  static const double xl = 28;

  /// Fully rounded (pills, avatars).
  static const double full = 999;

  /// [sm] as a [BorderRadius].
  static const BorderRadius smAll = BorderRadius.all(Radius.circular(sm));

  /// [md] as a [BorderRadius].
  static const BorderRadius mdAll = BorderRadius.all(Radius.circular(md));

  /// [lg] as a [BorderRadius].
  static const BorderRadius lgAll = BorderRadius.all(Radius.circular(lg));

  /// Top-rounded sheet shape.
  static const BorderRadius sheet = BorderRadius.vertical(
    top: Radius.circular(xl),
  );
}

/// Material 3 surface-tint elevations (kept low; the brand is flat + tonal).
abstract final class NovaElevation {
  /// Flat.
  static const double none = 0;

  /// Cards.
  static const double low = 1;

  /// Raised controls (bottom bar, FAB).
  static const double medium = 3;

  /// Dialogs, menus.
  static const double high = 6;
}

/// Animation timings and curves: the one set every animation uses. All
/// transitions take 150–300 ms.
abstract final class NovaMotion {
  /// 150 ms – press feedback and toggles.
  static const Duration fast = Duration(milliseconds: 150);

  /// 200 ms – fades and most transitions.
  static const Duration normal = Duration(milliseconds: 200);

  /// 300 ms – pages, sheets and larger changes.
  static const Duration slow = Duration(milliseconds: 300);

  /// Skeleton shimmer period (a loop, not a transition).
  static const Duration shimmer = Duration(milliseconds: 1400);

  /// Default easing.
  static const Curve standard = Curves.easeOutCubic;

  /// Emphasised entrance.
  static const Curve emphasized = Curves.easeInOutCubicEmphasized;

  /// A small overshoot for toggles and the like heart.
  static const Curve pop = Curves.easeOutBack;

  /// Bottom sheets (`sheetAnimationStyle`).
  static const AnimationStyle sheet = AnimationStyle(
    duration: slow,
    reverseDuration: normal,
  );
}

/// Component sizes shared by several widgets.
abstract final class NovaSizes {
  /// Minimum accessible touch target (Material/iOS guidance: 48 dp).
  static const double minTapTarget = 48;

  /// Default button height.
  static const double buttonHeight = 52;

  /// Compact button height.
  static const double buttonHeightSmall = 40;

  /// Bottom bar height (excluding the system inset).
  static const double bottomBarHeight = 64;

  /// Diameter of the centre "Create" action.
  static const double createButton = 52;

  /// Widest content column on tablets / desktop-class windows.
  static const double maxContentWidth = 640;

  /// Widest form column (auth, settings).
  static const double maxFormWidth = 480;

  /// Largest text scale of compact navigation (bottom bar, feed tabs, story
  /// names), as Material's `NavigationBar` does; content scales freely.
  static const double maxChromeTextScale = 1.3;
}

/// Window-size classes (Material 3 compact / medium / expanded).
abstract final class NovaBreakpoints {
  /// Windows narrower than this are phones.
  static const double medium = 600;

  /// Windows at least this wide are large tablets / desktops.
  static const double expanded = 840;
}
