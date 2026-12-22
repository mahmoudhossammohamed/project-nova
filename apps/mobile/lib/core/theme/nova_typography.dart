import 'package:material_ui/material_ui.dart';

/// Builds the app type scale.
///
/// The primary family follows the locale (`Inter` for Latin, `IBM Plex Sans
/// Arabic` for Arabic); the other family is the fallback so mixed content
/// (an Arabic name in an English UI and vice-versa) renders in a bundled font.
abstract final class NovaTypography {
  /// Latin family bundled in `assets/fonts/inter`.
  static const String latinFamily = 'Inter';

  /// Arabic family bundled in `assets/fonts/ibm_plex_sans_arabic`.
  static const String arabicFamily = 'IBM Plex Sans Arabic';

  /// Primary family for [languageCode].
  static String familyFor(String languageCode) =>
      languageCode == 'ar' ? arabicFamily : latinFamily;

  /// The Material 3 text theme for [languageCode].
  ///
  /// Arabic uses zero letter-spacing (tracking breaks cursive joining) and a
  /// slightly taller line height for diacritics.
  static TextTheme textTheme(String languageCode) {
    final isArabic = languageCode == 'ar';
    final family = familyFor(languageCode);
    final fallback = [isArabic ? latinFamily : arabicFamily];

    TextStyle style(
      double size,
      FontWeight weight, {
      double height = 1.4,
      double tracking = 0,
    }) => TextStyle(
      fontFamily: family,
      fontFamilyFallback: fallback,
      fontSize: size,
      fontWeight: weight,
      height: isArabic ? height + 0.1 : height,
      letterSpacing: isArabic ? 0 : tracking,
    );

    return TextTheme(
      displayLarge: style(48, FontWeight.w700, height: 1.15, tracking: -1),
      displayMedium: style(40, FontWeight.w700, height: 1.15, tracking: -0.5),
      displaySmall: style(32, FontWeight.w700, height: 1.2, tracking: -0.25),
      headlineLarge: style(28, FontWeight.w700, height: 1.25),
      headlineMedium: style(24, FontWeight.w600, height: 1.25),
      headlineSmall: style(20, FontWeight.w600, height: 1.3),
      titleLarge: style(20, FontWeight.w600, height: 1.3),
      titleMedium: style(16, FontWeight.w600, tracking: 0.1),
      titleSmall: style(14, FontWeight.w600, tracking: 0.1),
      bodyLarge: style(16, FontWeight.w400, height: 1.5),
      bodyMedium: style(14, FontWeight.w400, height: 1.45),
      bodySmall: style(12, FontWeight.w400, tracking: 0.1),
      labelLarge: style(14, FontWeight.w600, tracking: 0.1),
      labelMedium: style(12, FontWeight.w500, tracking: 0.2),
      labelSmall: style(11, FontWeight.w500, tracking: 0.2),
    );
  }
}
