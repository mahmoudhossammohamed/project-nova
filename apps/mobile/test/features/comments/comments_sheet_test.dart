import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/features/comments/data/comments_repository.dart';
import 'package:nova_app/features/comments/presentation/widgets/comments_sheet.dart';
import 'package:nova_app/shared/models/comment_view.dart';
import 'package:nova_app/shared/models/report_reason.dart';
import 'package:nova_app/shared/models/user_summary.dart';

import '../../support/harness.dart';

CommentView comment(String id, {String body = 'Nice', int replies = 0}) =>
    CommentView(
      id: id,
      videoId: 'v1',
      author: UserSummary(
        id: 'u$id',
        username: 'user$id',
        displayName: 'U $id',
      ),
      body: body,
      repliesCount: replies,
      likesCount: 2,
    );

class FakeComments implements CommentsRepository {
  List<CommentView> items = [];
  Object? error;
  Completer<void>? gate;
  final List<String> posted = [];

  @override
  Future<CursorPage<CommentView>> comments(
    String videoId, {
    required CommentSort sort,
    String? cursor,
  }) async {
    await gate?.future;
    final e = error;
    if (e != null) throw e;
    return CursorPage(items: items);
  }

  @override
  Future<CommentView> post(
    String videoId,
    String body, {
    String? parentId,
  }) async {
    posted.add(body);
    return comment('new', body: body);
  }

  @override
  Future<CursorPage<CommentView>> replies(
    String commentId, {
    String? cursor,
  }) async => CursorPage(items: [comment('r1', body: 'a reply')]);

  @override
  Future<void> delete(String commentId) async {}

  @override
  Future<({bool liked, int likesCount})> setLiked(
    String commentId, {
    required bool like,
  }) async => (liked: like, likesCount: like ? 3 : 2);

  @override
  Future<void> report(
    String commentId,
    ReportReason reason, {
    String? details,
  }) async {}
}

void main() {
  late FakeComments repo;
  late TestHarness h;

  Future<void> pumpSheet(
    WidgetTester tester, {
    bool allowComments = true,
    Locale locale = const Locale('en'),
    Brightness brightness = Brightness.light,
  }) async {
    tester.view.physicalSize = const Size(800, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      h.app(
        locale: locale,
        brightness: brightness,
        extraOverrides: [commentsRepositoryProvider.overrideWithValue(repo)],
        child: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: TextButton(
                onPressed: () => unawaited(
                  showCommentsSheet(
                    context,
                    videoId: 'v1',
                    commentCount: 2,
                    allowComments: allowComments,
                  ),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
  }

  setUp(() async {
    repo = FakeComments();
    h = await TestHarness.create();
  });

  testWidgets('shows a skeleton while loading, then the comments', (
    tester,
  ) async {
    repo
      ..items = [comment('1', body: 'First!'), comment('2', body: 'Second')]
      ..gate = Completer<void>();
    await pumpSheet(tester);
    expect(find.text('First!'), findsNothing);
    repo.gate!.complete();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('First!'), findsOneWidget);
    expect(find.text('Second'), findsOneWidget);
    expect(find.text('Top'), findsOneWidget);
    expect(find.text('Newest'), findsOneWidget);
  });

  testWidgets('empty state', (tester) async {
    await pumpSheet(tester);
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('No comments yet'), findsOneWidget);
  });

  testWidgets('error state offers a retry that recovers', (tester) async {
    repo.error = const OfflineFailure();
    await pumpSheet(tester);
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('Try again'), findsOneWidget);
    repo
      ..error = null
      ..items = [comment('1', body: 'Back online')];
    await tester.tap(find.text('Try again'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('Back online'), findsOneWidget);
  });

  testWidgets('posting adds the comment optimistically', (tester) async {
    repo.items = [comment('1')];
    await pumpSheet(tester);
    await tester.pump(const Duration(milliseconds: 100));
    await tester.enterText(find.byType(TextField).last, 'My take');
    await tester.pump();
    await tester.tap(find.byTooltip('Send'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(repo.posted, ['My take']);
    expect(find.text('My take'), findsOneWidget);
  });

  testWidgets('with reduce motion, posting jumps to the top', (tester) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    repo.items = [for (var i = 0; i < 40; i++) comment('$i', body: 'c$i')];
    await pumpSheet(tester);
    await tester.pump(const Duration(milliseconds: 100));
    final list = find.byType(Scrollable).first;
    // The first drag only grows the sheet; the second scrolls its list.
    await tester.drag(list, const Offset(0, -600));
    await tester.pumpAndSettle();
    await tester.drag(list, const Offset(0, -600));
    await tester.pumpAndSettle();
    final position = tester.state<ScrollableState>(list).position;
    expect(position.pixels, greaterThan(0));

    await tester.enterText(find.byType(TextField).last, 'Top please');
    await tester.pump();
    await tester.tap(find.byTooltip('Send'));
    await tester.pump();
    expect(position.pixels, 0);
  });

  testWidgets('comments turned off hides the composer', (tester) async {
    await pumpSheet(tester, allowComments: false);
    await tester.pump(const Duration(milliseconds: 100));
    expect(
      find.text('Comments are turned off for this video.'),
      findsOneWidget,
    );
    expect(find.byType(TextField), findsNothing);
  });

  testWidgets('replies expand on demand', (tester) async {
    repo.items = [comment('1', replies: 1)];
    await pumpSheet(tester);
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tap(find.text('View 1 reply'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('a reply'), findsOneWidget);
  });

  for (final brightness in Brightness.values) {
    testWidgets('renders in Arabic RTL (${brightness.name})', (tester) async {
      repo.items = [comment('1', body: 'مرحبا')];
      await pumpSheet(
        tester,
        locale: const Locale('ar'),
        brightness: brightness,
      );
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.text('مرحبا'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
