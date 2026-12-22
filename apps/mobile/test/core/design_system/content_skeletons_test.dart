import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/nova_theme_extension.dart';

import '../../support/harness.dart';

void main() {
  const skeletons = <String, Widget>{
    'feed': NovaFeedSkeleton(),
    'story': NovaStorySkeleton(),
    'media': NovaMediaSkeleton(),
    'chat': NovaChatSkeleton(),
    'profile': NovaProfileSkeleton(),
    'media rows': NovaMediaRowsSkeleton(),
    'form': NovaFormSkeleton(),
    'detail': NovaDetailSkeleton(),
    'stats': NovaStatsSkeleton(),
  };

  for (final MapEntry(key: name, value: skeleton) in skeletons.entries) {
    testWidgets('$name skeleton fits a small RTL phone with large text', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      tester.view.physicalSize = const Size(320, 568);
      tester.view.devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.view.reset);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await tester.pumpWidget(
        wrap(Scaffold(body: skeleton), locale: const Locale('ar')),
      );
      await tester.pump(const Duration(milliseconds: 700)); // mid-shimmer
      expect(tester.takeException(), isNull);
      final loading = lookupAppLocalizations(const Locale('ar')).commonLoading;
      expect(find.bySemanticsLabel(loading), findsOneWidget);
      semantics.dispose();
    });
  }

  testWidgets('skeletons on video stay dark in light mode', (tester) async {
    await tester.pumpWidget(wrap(const NovaFeedSkeleton()));
    final box = tester.widget<DecoratedBox>(
      find
          .descendant(
            of: find.byType(NovaSkeleton).first,
            matching: find.byType(DecoratedBox),
          )
          .first,
    );
    expect(
      (box.decoration as BoxDecoration).color,
      NovaTheme.dark.skeletonBase,
    );
  });
}
