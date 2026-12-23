import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';

import '../../support/harness.dart';

void main() {
  Widget pressable({bool enabled = true}) => NovaPressScale(
    enabled: enabled,
    child: const SizedBox.square(
      dimension: 100,
      child: ColoredBox(color: Colors.teal),
    ),
  );

  double scale(WidgetTester tester) =>
      tester.widget<AnimatedScale>(find.byType(AnimatedScale)).scale;

  Future<TestGesture> press(WidgetTester tester) async {
    final gesture = await tester.startGesture(
      tester.getCenter(find.byType(NovaPressScale)),
    );
    await tester.pump();
    return gesture;
  }

  testWidgets('shrinks as soon as the finger lands, until it lifts', (
    tester,
  ) async {
    await pumpWrapped(tester, pressable());
    final gesture = await press(tester);
    expect(scale(tester), 0.96);
    await gesture.up();
    await tester.pump();
    expect(scale(tester), 1);
  });

  testWidgets('lets go once the finger starts to scroll', (tester) async {
    await pumpWrapped(tester, pressable());
    final gesture = await press(tester);
    await gesture.moveBy(const Offset(0, 40));
    await tester.pump();
    expect(scale(tester), 1);
    await gesture.up();
  });

  testWidgets('survives being removed while pressed', (tester) async {
    var shown = true;
    late StateSetter update;
    await pumpWrapped(
      tester,
      StatefulBuilder(
        builder: (context, setState) {
          update = setState;
          return shown ? pressable() : const SizedBox();
        },
      ),
    );
    final gesture = await press(tester);
    update(() => shown = false);
    await tester.pump();
    await gesture.up();
    expect(tester.takeException(), isNull);
  });

  testWidgets('stays still when disabled or with reduce motion', (
    tester,
  ) async {
    await pumpWrapped(tester, pressable(enabled: false));
    var gesture = await press(tester);
    expect(scale(tester), 1);
    await gesture.up();

    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await pumpWrapped(tester, pressable());
    gesture = await press(tester);
    expect(scale(tester), 1);
    await gesture.up();
  });
}
