import 'package:material_ui/material_ui.dart';

/// Brand palette. Contrast of every text/background pair used by the
/// [ColorScheme]s below is verified (≥ 4.5:1) in `test/core/theme`.
///
/// Identity: deep indigo → violet gradient with a warm ember accent.
abstract final class NovaPalette {
  /// Deep indigo (light-mode primary).
  static const Color indigo = Color(0xFF4B35C9);

  /// Violet (gradient end).
  static const Color violet = Color(0xFF8B3FD9);

  /// Ember orange (accent).
  static const Color ember = Color(0xFFB43F0A);

  /// Soft lilac (dark-mode primary).
  static const Color lilac = Color(0xFFC9BFFF);

  /// Warm peach (dark-mode accent).
  static const Color peach = Color(0xFFFFB59A);
}

/// Light & dark Material 3 colour schemes (hand-tuned, not seed-generated, so
/// brand colours stay exact).
abstract final class NovaColorSchemes {
  /// Light scheme.
  static const ColorScheme light = ColorScheme(
    brightness: Brightness.light,
    primary: NovaPalette.indigo,
    onPrimary: Color(0xFFFFFFFF),
    primaryContainer: Color(0xFFE6E0FF),
    onPrimaryContainer: Color(0xFF1A0B66),
    secondary: NovaPalette.ember,
    onSecondary: Color(0xFFFFFFFF),
    secondaryContainer: Color(0xFFFFDDCF),
    onSecondaryContainer: Color(0xFF3B1100),
    tertiary: Color(0xFF00696B),
    onTertiary: Color(0xFFFFFFFF),
    tertiaryContainer: Color(0xFFB7F0F0),
    onTertiaryContainer: Color(0xFF002021),
    error: Color(0xFFB3261E),
    onError: Color(0xFFFFFFFF),
    errorContainer: Color(0xFFFFDAD6),
    onErrorContainer: Color(0xFF410002),
    surface: Color(0xFFFCF9FF),
    onSurface: Color(0xFF1B1A22),
    onSurfaceVariant: Color(0xFF4A4857),
    outline: Color(0xFF767385),
    outlineVariant: Color(0xFFCBC7D8),
    shadow: Color(0xFF000000),
    scrim: Color(0xFF000000),
    inverseSurface: Color(0xFF302F38),
    onInverseSurface: Color(0xFFF3EFFA),
    inversePrimary: NovaPalette.lilac,
    surfaceTint: NovaPalette.indigo,
    surfaceContainerLowest: Color(0xFFFFFFFF),
    surfaceContainerLow: Color(0xFFF6F2FD),
    surfaceContainer: Color(0xFFF0ECF8),
    surfaceContainerHigh: Color(0xFFEAE6F2),
    surfaceContainerHighest: Color(0xFFE4E0EC),
  );

  /// Dark scheme.
  static const ColorScheme dark = ColorScheme(
    brightness: Brightness.dark,
    primary: NovaPalette.lilac,
    onPrimary: Color(0xFF22108A),
    primaryContainer: Color(0xFF392AA8),
    onPrimaryContainer: Color(0xFFE6E0FF),
    secondary: NovaPalette.peach,
    onSecondary: Color(0xFF591C00),
    secondaryContainer: Color(0xFF7F2D05),
    onSecondaryContainer: Color(0xFFFFDDCF),
    tertiary: Color(0xFF6FD9DB),
    onTertiary: Color(0xFF003738),
    tertiaryContainer: Color(0xFF004F51),
    onTertiaryContainer: Color(0xFFB7F0F0),
    error: Color(0xFFFFB4AB),
    onError: Color(0xFF690005),
    errorContainer: Color(0xFF93000A),
    onErrorContainer: Color(0xFFFFDAD6),
    surface: Color(0xFF121117),
    onSurface: Color(0xFFE6E3EE),
    onSurfaceVariant: Color(0xFFC9C5D6),
    outline: Color(0xFF938FA3),
    outlineVariant: Color(0xFF494657),
    shadow: Color(0xFF000000),
    scrim: Color(0xFF000000),
    inverseSurface: Color(0xFFE6E3EE),
    onInverseSurface: Color(0xFF302F38),
    inversePrimary: NovaPalette.indigo,
    surfaceTint: NovaPalette.lilac,
    surfaceContainerLowest: Color(0xFF0D0C11),
    surfaceContainerLow: Color(0xFF1A191F),
    surfaceContainer: Color(0xFF1E1D24),
    surfaceContainerHigh: Color(0xFF29272F),
    surfaceContainerHighest: Color(0xFF34323A),
  );
}
