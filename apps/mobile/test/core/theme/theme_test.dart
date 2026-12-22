import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/l10n/locale_controller.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_colors.dart';
import 'package:nova_app/core/theme/nova_theme_extension.dart';
import 'package:nova_app/core/theme/nova_typography.dart';
import 'package:nova_app/core/theme/theme_mode_controller.dart';

import '../../support/harness.dart';

double _luminance(Color c) {
  double channel(double v) =>
      v <= 0.03928 ? v / 12.92 : math.pow((v + 0.055) / 1.055, 2.4).toDouble();
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

double contrast(Color a, Color b) {
  final la = _luminance(a);
  final lb = _luminance(b);
  final hi = math.max(la, lb);
  final lo = math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

void main() {
  group('colour contrast (WCAG AA, text ≥ 4.5:1)', () {
    final schemes = {
      'light': NovaColorSchemes.light,
      'dark': NovaColorSchemes.dark,
    };
    for (final entry in schemes.entries) {
      final s = entry.value;
      final pairs = <String, (Color, Color)>{
        'onSurface/surface': (s.onSurface, s.surface),
        'onSurface/surfaceContainer': (s.onSurface, s.surfaceContainer),
        'onSurfaceVariant/surface': (s.onSurfaceVariant, s.surface),
        'onSurfaceVariant/surfaceContainerHighest': (
          s.onSurfaceVariant,
          s.surfaceContainerHighest,
        ),
        'onPrimary/primary': (s.onPrimary, s.primary),
        'onPrimaryContainer/primaryContainer': (
          s.onPrimaryContainer,
          s.primaryContainer,
        ),
        'onSecondary/secondary': (s.onSecondary, s.secondary),
        'onSecondaryContainer/secondaryContainer': (
          s.onSecondaryContainer,
          s.secondaryContainer,
        ),
        'onTertiary/tertiary': (s.onTertiary, s.tertiary),
        'onError/error': (s.onError, s.error),
        'onErrorContainer/errorContainer': (
          s.onErrorContainer,
          s.errorContainer,
        ),
        'onInverseSurface/inverseSurface': (
          s.onInverseSurface,
          s.inverseSurface,
        ),
        'primary/surface (links, ghost buttons)': (s.primary, s.surface),
        'error/surface (error text)': (s.error, s.surface),
      };
      for (final pair in pairs.entries) {
        test('${entry.key}: ${pair.key}', () {
          expect(
            contrast(pair.value.$1, pair.value.$2),
            greaterThanOrEqualTo(4.5),
          );
        });
      }
    }

    test('semantic colours (success/warning/verified) remain readable', () {
      for (final (theme, scheme) in [
        (NovaTheme.light, NovaColorSchemes.light),
        (NovaTheme.dark, NovaColorSchemes.dark),
      ]) {
        expect(
          contrast(theme.onSuccess, theme.success),
          greaterThanOrEqualTo(4.5),
        );
        expect(
          contrast(theme.onWarning, theme.warning),
          greaterThanOrEqualTo(4.5),
        );
        expect(
          contrast(theme.verified, scheme.surface),
          greaterThanOrEqualTo(3),
        );
      }
    });
  });

  group('typography', () {
    test('font family follows the locale', () {
      expect(NovaTypography.familyFor('en'), NovaTypography.latinFamily);
      expect(NovaTypography.familyFor('ar'), NovaTypography.arabicFamily);
      expect(
        AppTheme.light('ar').textTheme.bodyMedium?.fontFamily,
        NovaTypography.arabicFamily,
      );
      expect(
        AppTheme.dark('en').textTheme.bodyMedium?.fontFamily,
        NovaTypography.latinFamily,
      );
    });

    test('themes are Material 3 with the Nova extension', () {
      for (final theme in [AppTheme.light('en'), AppTheme.dark('ar')]) {
        expect(theme.useMaterial3, isTrue);
        expect(theme.extension<NovaTheme>(), isNotNull);
      }
      expect(AppTheme.light('en').brightness, Brightness.light);
      expect(AppTheme.dark('en').brightness, Brightness.dark);
    });
  });

  group('persisted appearance and language', () {
    test('theme mode defaults to system and is persisted', () async {
      final h = await TestHarness.create(withDefaultRoutes: false);
      final container = h.container();
      expect(container.read(themeModeControllerProvider), ThemeMode.system);

      await container
          .read(themeModeControllerProvider.notifier)
          .select(ThemeMode.dark);
      expect(container.read(themeModeControllerProvider), ThemeMode.dark);
      expect(h.prefs.getString('nova.pref.themeMode'), 'dark');

      final restored = (await TestHarness.create(
        preferences: {'nova.pref.themeMode': 'dark'},
        withDefaultRoutes: false,
      )).container();
      expect(restored.read(themeModeControllerProvider), ThemeMode.dark);
    });

    test('language choice is persisted and overrides the system', () async {
      final h = await TestHarness.create(withDefaultRoutes: false);
      final container = h.container();
      expect(container.read(localeControllerProvider), isNull);
      expect(
        container.read(effectiveLocaleProvider),
        resolveSupportedLocale(null),
      );

      await container
          .read(localeControllerProvider.notifier)
          .select(const Locale('ar'));
      expect(container.read(effectiveLocaleProvider), const Locale('ar'));
      expect(h.prefs.getString('nova.pref.locale'), 'ar');

      await container.read(localeControllerProvider.notifier).select(null);
      expect(container.read(localeControllerProvider), isNull);
      expect(h.prefs.getString('nova.pref.locale'), isNull);
    });

    test('unsupported locales fall back to English; Arabic is RTL', () {
      expect(resolveSupportedLocale(const Locale('fr')), const Locale('en'));
      expect(
        resolveSupportedLocale(const Locale('ar', 'EG')).languageCode,
        'ar',
      );
      expect(isRtlLocale(const Locale('ar')), isTrue);
      expect(isRtlLocale(const Locale('en')), isFalse);
    });
  });

  testWidgets('both themes render', (tester) async {
    for (final brightness in Brightness.values) {
      await tester.pumpWidget(
        ProviderScope(
          retry: (_, _) => null,
          child: wrap(
            const Scaffold(body: Text('hello')),
            brightness: brightness,
          ),
        ),
      );
      expect(find.text('hello'), findsOneWidget);
    }
  });
}
