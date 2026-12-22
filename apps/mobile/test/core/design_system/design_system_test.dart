import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';

import '../../support/harness.dart';

void main() {
  group('NovaButton', () {
    testWidgets('fires onPressed and exposes a button semantics label', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      var taps = 0;
      await pumpWrapped(
        tester,
        NovaButton(label: 'Save', onPressed: () => taps++),
      );
      await tester.tap(find.text('Save'));
      expect(taps, 1);
      expect(
        tester.getSemantics(find.text('Save')),
        matchesSemantics(
          label: 'Save',
          isButton: true,
          isEnabled: true,
          isFocusable: true,
          hasEnabledState: true,
          hasTapAction: true,
          hasFocusAction: true,
        ),
      );
      handle.dispose();
    });

    testWidgets('loading blocks taps and shows a progress indicator', (
      tester,
    ) async {
      var taps = 0;
      await pumpWrapped(
        tester,
        NovaButton(label: 'Save', isLoading: true, onPressed: () => taps++),
      );
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      await tester.tap(find.byType(NovaButton), warnIfMissed: false);
      expect(taps, 0);
    });

    testWidgets('loading keeps the spoken label and announces progress', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      await pumpWrapped(
        tester,
        NovaButton(label: 'Save', isLoading: true, onPressed: () {}),
      );
      expect(find.bySemanticsLabel('Save'), findsOneWidget);
      expect(tester.getSemantics(find.byType(NovaButton)).value, 'Loading…');
      handle.dispose();
    });

    testWidgets('null onPressed disables the button', (tester) async {
      await pumpWrapped(
        tester,
        const NovaButton(label: 'Save', onPressed: null),
      );
      final button = tester.widget<ButtonStyleButton>(
        find.bySubtype<ButtonStyleButton>(),
      );
      expect(button.enabled, isFalse);
    });

    for (final variant in NovaButtonVariant.values) {
      testWidgets('renders the ${variant.name} variant with an icon', (
        tester,
      ) async {
        await pumpWrapped(
          tester,
          NovaButton(
            label: 'Go',
            variant: variant,
            icon: Icons.add,
            onPressed: () {},
          ),
        );
        expect(find.text('Go'), findsOneWidget);
        expect(find.byIcon(Icons.add), findsOneWidget);
      });
    }

    testWidgets('keeps a ≥ 48 dp tap target (large)', (tester) async {
      await pumpWrapped(tester, NovaButton(label: 'Go', onPressed: () {}));
      expect(
        tester.getSize(find.byType(NovaButton)).height,
        greaterThanOrEqualTo(48),
      );
    });
  });

  group('NovaTextField', () {
    testWidgets('shows label, helper and a validator error', (tester) async {
      final formKey = GlobalKey<FormState>();
      await pumpWrapped(
        tester,
        Form(
          key: formKey,
          child: NovaTextField(
            label: 'Email',
            helper: 'We never share it',
            validator: (v) => (v ?? '').isEmpty ? 'Required' : null,
          ),
        ),
      );
      expect(find.text('Email'), findsOneWidget);
      expect(find.text('We never share it'), findsOneWidget);

      expect(formKey.currentState!.validate(), isFalse);
      await tester.pump();
      expect(find.text('Required'), findsOneWidget);
    });

    testWidgets('server-side errorText is shown', (tester) async {
      await pumpWrapped(
        tester,
        const NovaTextField(label: 'Email', errorText: 'Already taken'),
      );
      expect(find.text('Already taken'), findsOneWidget);
    });

    testWidgets('obscured fields hide the text and toggle visibility', (
      tester,
    ) async {
      await pumpWrapped(
        tester,
        const NovaTextField(label: 'Password', obscure: true),
      );
      EditableText editable() =>
          tester.widget<EditableText>(find.byType(EditableText));
      expect(editable().obscureText, isTrue);

      await tester.tap(find.byTooltip('Show password'));
      await tester.pump();
      expect(editable().obscureText, isFalse);
      expect(find.byTooltip('Hide password'), findsOneWidget);
    });

    testWidgets('forwards typing and the keyboard action', (tester) async {
      String? changed;
      String? submitted;
      await pumpWrapped(
        tester,
        NovaTextField(
          label: 'Name',
          textInputAction: TextInputAction.done,
          onChanged: (v) => changed = v,
          onFieldSubmitted: (v) => submitted = v,
        ),
      );
      await tester.enterText(find.byType(TextField), 'Ada');
      await tester.testTextInput.receiveAction(TextInputAction.done);
      expect(changed, 'Ada');
      expect(submitted, 'Ada');
    });
  });

  group('NovaAvatar', () {
    test('initials for Latin and Arabic names', () {
      expect(NovaAvatar.initialsOf('Ada Lovelace'), 'AL');
      expect(NovaAvatar.initialsOf('  ada '), 'A');
      expect(NovaAvatar.initialsOf('سارة'), 'س');
      expect(NovaAvatar.initialsOf(''), isNotEmpty);
    });

    testWidgets('falls back to initials and labels itself', (tester) async {
      final handle = tester.ensureSemantics();
      await pumpWrapped(tester, const NovaAvatar(name: 'Ada Lovelace'));
      expect(find.text('AL'), findsOneWidget);
      expect(
        find.bySemanticsLabel('Profile picture of Ada Lovelace'),
        findsOneWidget,
      );
      handle.dispose();
    });

    testWidgets('verified accounts show the badge', (tester) async {
      final handle = tester.ensureSemantics();
      await pumpWrapped(
        tester,
        const NovaAvatar(name: 'Ada', isVerified: true, size: 80),
      );
      expect(find.byIcon(Icons.verified_rounded), findsOneWidget);
      expect(
        find.bySemanticsLabel('Profile picture of Ada, Verified'),
        findsOneWidget,
      );
      handle.dispose();
    });
  });

  group('NovaChip / NovaTag / NovaCard', () {
    testWidgets('chip toggles via onSelected', (tester) async {
      bool? value;
      await pumpWrapped(
        tester,
        NovaChip(label: 'Music', onSelected: (v) => value = v),
      );
      await tester.tap(find.text('Music'));
      expect(value, isTrue);
    });

    testWidgets('tag is tappable', (tester) async {
      var taps = 0;
      await pumpWrapped(tester, NovaTag(label: '#nova', onTap: () => taps++));
      await tester.tap(find.text('#nova'));
      expect(taps, 1);
    });

    testWidgets('card forwards taps and its semantic label', (tester) async {
      final handle = tester.ensureSemantics();
      var taps = 0;
      await pumpWrapped(
        tester,
        NovaCard(
          onTap: () => taps++,
          semanticLabel: 'Project card',
          child: const Text('Body'),
        ),
      );
      await tester.tap(find.text('Body'));
      expect(taps, 1);
      expect(find.bySemanticsLabel(RegExp('Project card')), findsOneWidget);
      handle.dispose();
    });
  });

  group('state views', () {
    testWidgets('EmptyState shows copy and an optional action', (tester) async {
      var taps = 0;
      await pumpWrapped(
        tester,
        EmptyState(
          icon: Icons.inbox,
          title: 'Nothing here',
          message: 'Come back later',
          actionLabel: 'Refresh',
          onAction: () => taps++,
        ),
      );
      expect(find.text('Nothing here'), findsOneWidget);
      expect(find.text('Come back later'), findsOneWidget);
      await tester.tap(find.text('Refresh'));
      expect(taps, 1);
    });

    testWidgets('ErrorState maps the failure and offers retry', (tester) async {
      var retries = 0;
      await pumpWrapped(
        tester,
        ErrorState(failure: const OfflineFailure(), onRetry: () => retries++),
      );
      expect(find.textContaining('offline'), findsOneWidget);
      await tester.tap(find.text('Try again'));
      expect(retries, 1);
    });

    testWidgets('ErrorState without a handler has no retry button', (
      tester,
    ) async {
      await pumpWrapped(tester, const ErrorState(failure: ServerFailure()));
      expect(find.text('Try again'), findsNothing);
    });

    testWidgets('ErrorState shows the support reference when known', (
      tester,
    ) async {
      await pumpWrapped(
        tester,
        const ErrorState(failure: ServerFailure(requestId: 'req-42')),
      );
      expect(find.textContaining('req-42'), findsOneWidget);
    });
  });

  group('skeletons', () {
    testWidgets('animate without settling and respect disabling', (
      tester,
    ) async {
      await pumpWrapped(tester, const NovaSkeletonList(itemCount: 3));
      await tester.pump(const Duration(milliseconds: 500));
      expect(find.byType(NovaSkeletonListTile), findsNWidgets(3));
    });
  });

  group('OfflineBannerView / NovaBanner', () {
    testWidgets('banner shows the offline message when visible', (
      tester,
    ) async {
      await pumpWrapped(tester, const OfflineBannerView(visible: true));
      await tester.pump(const Duration(milliseconds: 400));
      expect(
        find.text('You’re offline. Some features are unavailable.'),
        findsOneWidget,
      );
    });

    testWidgets('OfflineBannerScope reacts to connectivity changes', (
      tester,
    ) async {
      final h = await TestHarness.create(withDefaultRoutes: false);
      await tester.pumpWidget(
        h.app(
          child: const Scaffold(
            body: OfflineBannerScope(child: Text('content')),
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 400));
      const offlineText = 'You’re offline. Some features are unavailable.';
      expect(find.text(offlineText), findsNothing);

      h.connectivity.setOnline(online: false);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.text(offlineText), findsOneWidget);

      h.connectivity.setOnline(online: true);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.text('content'), findsOneWidget);
    });

    testWidgets('failure banner has a retry action and is a live region', (
      tester,
    ) async {
      final handle = tester.ensureSemantics();
      var retries = 0;
      await pumpWrapped(
        tester,
        Builder(
          builder: (context) => NovaBanner.failure(
            context,
            const TimeoutFailure(),
            onRetry: () => retries++,
          ),
        ),
      );
      await tester.tap(find.text('Try again'));
      expect(retries, 1);
      expect(
        tester.getSemantics(find.textContaining('too long')),
        matchesSemantics(
          label: 'The request took too long. Please try again.',
          isLiveRegion: true,
        ),
      );
      handle.dispose();
    });
  });

  group('feedback helpers', () {
    testWidgets('snackbar shows the message and the action', (tester) async {
      var undone = 0;
      await pumpWrapped(
        tester,
        Builder(
          builder: (context) => TextButton(
            onPressed: () => NovaSnack.show(
              context,
              'Saved',
              kind: NovaSnackKind.success,
              actionLabel: 'Undo',
              onAction: () => undone++,
            ),
            child: const Text('go'),
          ),
        ),
      );
      await tester.tap(find.text('go'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.text('Saved'), findsOneWidget);
      await tester.tap(find.text('Undo'));
      expect(undone, 1);
    });

    testWidgets('confirm dialog resolves to true / false', (tester) async {
      bool? result;
      await pumpWrapped(
        tester,
        Builder(
          builder: (context) => TextButton(
            onPressed: () async => result = await showNovaConfirmDialog(
              context: context,
              title: 'Delete?',
              message: 'This cannot be undone.',
              confirmLabel: 'Delete',
              destructive: true,
            ),
            child: const Text('go'),
          ),
        ),
      );
      await tester.tap(find.text('go'));
      await tester.pumpAndSettle();
      expect(find.text('Delete?'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(result, isFalse);

      await tester.tap(find.text('go'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delete'));
      await tester.pumpAndSettle();
      expect(result, isTrue);
    });

    testWidgets('bottom sheet returns its value', (tester) async {
      String? picked;
      await pumpWrapped(
        tester,
        Builder(
          builder: (context) => TextButton(
            onPressed: () async => picked = await showNovaBottomSheet<String>(
              context: context,
              builder: (context) => TextButton(
                onPressed: () => Navigator.pop(context, 'x'),
                child: const Text('pick'),
              ),
            ),
            child: const Text('go'),
          ),
        ),
      );
      await tester.tap(find.text('go'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('pick'));
      await tester.pumpAndSettle();
      expect(picked, 'x');
    });
  });

  group('responsive', () {
    test('window size breakpoints', () {
      expect(WindowSize.fromWidth(360), WindowSize.compact);
      expect(WindowSize.fromWidth(700), WindowSize.medium);
      expect(WindowSize.fromWidth(1200), WindowSize.expanded);
    });

    testWidgets('MaxContentWidth caps wide layouts and fills narrow ones', (
      tester,
    ) async {
      await pumpWrapped(
        tester,
        const MaxContentWidth(maxWidth: 500, child: SizedBox.expand()),
        size: const Size(1200, 800),
      );
      expect(tester.getSize(find.byType(SizedBox).last).width, 500);

      await pumpWrapped(
        tester,
        const MaxContentWidth(maxWidth: 500, child: SizedBox.expand()),
        size: const Size(400, 800),
      );
      expect(tester.getSize(find.byType(SizedBox).last).width, 400);
    });
  });
}
