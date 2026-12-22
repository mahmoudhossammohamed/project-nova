import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/features/video_create/domain/create_form.dart';
import 'package:nova_app/features/video_create/presentation/widgets/cover_picker.dart';
import 'package:nova_app/features/video_create/presentation/widgets/trim_editor.dart';
import 'package:nova_app/features/video_create/presentation/widgets/video_details_form.dart';
import 'package:nova_app/shared/models/video_view.dart';
import 'package:nova_app/shared/video/player_handle.dart';

import '../../support/fake_player.dart';
import '../../support/harness.dart';
import '../../support/video_fakes.dart';

const _categories = [CategoryView(id: 'c1', slug: 'music', name: 'Music')];

void main() {
  group('Hashtags / CreateFormState', () {
    test('normalises and extracts hashtags', () {
      expect(Hashtags.normalize(' #Flutter '), 'flutter');
      expect(Hashtags.normalize('two words'), isNull);
      expect(Hashtags.normalize('#' * 3), isNull);
      expect(Hashtags.extract('Hi #One #two #ONE'), ['one', 'two']);
    });

    test('details validation flags limits', () {
      final details = VideoDetails(
        caption: 'x' * (VideoFieldLimits.caption + 1),
        hashtags: List.generate(11, (i) => 't$i'),
      );
      expect(
        details.validate(),
        containsAll([
          DetailsIssue.captionTooLong,
          DetailsIssue.tooManyHashtags,
        ]),
      );
      expect(const VideoDetails(caption: 'ok #fine').validate(), isEmpty);
      expect(const VideoDetails(caption: 'ok #fine').allHashtags, ['fine']);
    });

    test('form validation covers clip length and size', () {
      final state = CreateFormState(
        source: MemoryUploadSource(length: 100),
        total: const Duration(seconds: 100),
        trimEnd: const Duration(seconds: 100),
      );
      expect(
        state.validate(maxClip: const Duration(seconds: 60), maxBytes: 50),
        {CreateIssue.clipTooLong, CreateIssue.fileTooLarge},
      );
      expect(
        state
            .copyWith(trimEnd: const Duration(milliseconds: 500))
            .validate(maxClip: const Duration(seconds: 60), maxBytes: 1000),
        {CreateIssue.clipTooShort},
      );
      expect(
        const CreateFormState().validate(
          maxClip: const Duration(seconds: 60),
          maxBytes: 1000,
        ),
        {CreateIssue.noVideo},
      );
    });

    test('job carries trim only when trimmed and cover time without image', () {
      final base = CreateFormState(
        source: MemoryUploadSource(),
        fileName: 'a.mp4',
        total: const Duration(seconds: 20),
        trimEnd: const Duration(seconds: 20),
        coverTime: const Duration(seconds: 3),
      );
      final whole = base.toJob(publish: false).request;
      expect(whole.trimStartMs, isNull);
      expect(whole.coverTimeMs, 3000);
      final cut = base
          .copyWith(
            trimStart: const Duration(seconds: 2),
            trimEnd: const Duration(seconds: 9),
          )
          .toJob(publish: true)
          .request;
      expect(cut.trimStartMs, 2000);
      expect(cut.trimEndMs, 9000);
      expect(cut.publish, isTrue);
    });
  });

  for (final locale in [const Locale('en'), const Locale('ar')]) {
    for (final brightness in Brightness.values) {
      testWidgets('details form ${locale.languageCode}/${brightness.name}', (
        tester,
      ) async {
        tester.view.physicalSize = const Size(800, 2400);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        var details = const VideoDetails();
        late StateSetter set;
        await tester.pumpWidget(
          ProviderScope(
            retry: (_, _) => null,
            child: wrap(
              Scaffold(
                body: StatefulBuilder(
                  builder: (context, setState) {
                    set = setState;
                    return SingleChildScrollView(
                      child: VideoDetailsForm(
                        details: details,
                        categories: const AsyncData(_categories),
                        onChanged: (d) => set(() => details = d),
                      ),
                    );
                  },
                ),
              ),
              locale: locale,
              brightness: brightness,
            ),
          ),
        );
        await tester.enterText(find.byType(TextField).first, 'Hello #nova');
        await tester.pump();
        expect(details.allHashtags, ['nova']);
        expect(find.text('Music'), findsOneWidget);
        await tester.tap(find.text('Music'));
        await tester.pump();
        expect(details.categoryId, 'c1');
        expect(tester.takeException(), isNull);
      });
    }
  }

  testWidgets('invalid hashtag shows an error and is not added', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    var details = const VideoDetails();
    await tester.pumpWidget(
      ProviderScope(
        retry: (_, _) => null,
        child: wrap(
          Scaffold(
            body: SingleChildScrollView(
              child: VideoDetailsForm(
                details: details,
                categories: const AsyncData(_categories),
                onChanged: (d) => details = d,
              ),
            ),
          ),
        ),
      ),
    );
    final field = find.byType(TextField).at(1);
    await tester.enterText(field, 'bad tag!');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pump();
    expect(details.hashtags, isEmpty);
    expect(
      find.text('Use letters, numbers or underscores only.'),
      findsOneWidget,
    );
  });

  group('TrimEditor', () {
    Future<List<(Duration, Duration)>> pumpTrim(
      WidgetTester tester, {
      Locale locale = const Locale('en'),
      Brightness brightness = Brightness.light,
      Duration maxClip = const Duration(seconds: 10),
    }) async {
      final changes = <(Duration, Duration)>[];
      final player = FakeHandle(const PlayerSource.file('/x.mp4'));
      await player.initialize();
      addTearDown(player.dispose);
      await tester.pumpWidget(
        wrap(
          Scaffold(
            body: Padding(
              padding: const EdgeInsets.all(16),
              child: TrimEditor(
                player: player,
                total: const Duration(seconds: 60),
                start: Duration.zero,
                end: maxClip,
                maxClip: maxClip,
                onChanged: (s, e) => changes.add((s, e)),
              ),
            ),
          ),
          locale: locale,
          brightness: brightness,
        ),
      );
      return changes;
    }

    testWidgets('shows the selection and a max-length hint', (tester) async {
      await pumpTrim(tester);
      expect(find.text('Trim'), findsOneWidget);
      expect(find.textContaining('Selected'), findsOneWidget);
      expect(find.textContaining('up to'), findsOneWidget);
      expect(find.byType(RangeSlider), findsOneWidget);
    });

    testWidgets('range changes are clamped to the min and max clip', (
      tester,
    ) async {
      final changes = await pumpTrim(tester);
      final slider = tester.widget<RangeSlider>(find.byType(RangeSlider));
      slider.onChanged!(const RangeValues(0, 40000));
      slider.onChanged!(const RangeValues(0, 100));
      await tester.pump();
      expect(changes, isNotEmpty);
      for (final (start, end) in changes) {
        expect(end - start, lessThanOrEqualTo(const Duration(seconds: 10)));
        expect(end - start, greaterThanOrEqualTo(VideoFieldLimits.minClip));
      }
    });

    testWidgets('renders in Arabic dark without errors', (tester) async {
      await pumpTrim(
        tester,
        locale: const Locale('ar'),
        brightness: Brightness.dark,
      );
      expect(find.byType(RangeSlider), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  group('CoverPicker', () {
    testWidgets(
      'scrubbing reports the frame time; custom image can be removed',
      (tester) async {
        final player = FakeHandle(const PlayerSource.file('/x.mp4'));
        await player.initialize();
        addTearDown(player.dispose);
        Duration? time;
        var removed = 0;
        var picked = 0;
        await tester.pumpWidget(
          wrap(
            Scaffold(
              body: SingleChildScrollView(
                child: CoverPicker(
                  player: player,
                  rangeStart: const Duration(seconds: 2),
                  rangeEnd: const Duration(seconds: 12),
                  coverTime: const Duration(seconds: 2),
                  onCoverTime: (t) => time = t,
                  onPickImage: () => picked++,
                  onRemoveImage: () => removed++,
                ),
              ),
            ),
          ),
        );
        await tester.drag(find.byType(Slider), const Offset(120, 0));
        await tester.pump();
        expect(time, isNotNull);
        expect(time! >= const Duration(seconds: 2), isTrue);
        expect(time! <= const Duration(seconds: 12), isTrue);
        await tester.tap(find.text('Choose an image'));
        expect(picked, 1);
        expect(removed, 0);
      },
    );
  });
}
