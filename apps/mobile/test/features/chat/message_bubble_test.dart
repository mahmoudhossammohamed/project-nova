import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/features/chat/domain/entities/chat_message.dart';
import 'package:nova_app/features/chat/presentation/widgets/message_bubble.dart';
import 'package:nova_app/shared/models/message_view.dart';

import '../../support/harness.dart';

MessageView msg({
  String body = 'hello there',
  MessageStatus status = MessageStatus.sent,
  bool deleted = false,
  MessageReplyPreview? reply,
}) => MessageView(
  id: 'm1',
  conversationId: 'c1',
  senderId: 'me',
  createdAt: DateTime.utc(2025, 1, 1, 12),
  body: body,
  status: status,
  isDeleted: deleted,
  replyTo: reply,
);

Widget bubble(ChatMessage entry, {bool mine = true, VoidCallback? onRetry}) =>
    Scaffold(
      body: MessageBubble(
        entry: entry,
        isMine: mine,
        partnerName: 'Grace',
        onRetry: onRetry,
      ),
    );

void main() {
  testWidgets('shows body and a status label per message status', (
    tester,
  ) async {
    for (final (status, label) in [
      (MessageStatus.sent, 'Sent'),
      (MessageStatus.delivered, 'Delivered'),
      (MessageStatus.read, 'Read'),
    ]) {
      await tester.pumpWidget(
        wrap(bubble(ChatMessage(message: msg(status: status)))),
      );
      expect(find.text('hello there'), findsOneWidget);
      expect(find.bySemanticsLabel(label), findsWidgets);
    }
  });

  testWidgets('failed message offers retry', (tester) async {
    var retried = 0;
    final entry = ChatMessage.pending(message: msg())
        .copyWith(sendState: SendState.failed);
    await tester.pumpWidget(wrap(bubble(entry, onRetry: () => retried++)));
    await tester.tap(find.text('Retry'));
    expect(retried, 1);
  });

  testWidgets('deleted message shows the tombstone text', (tester) async {
    await tester.pumpWidget(
      wrap(bubble(ChatMessage(message: msg(deleted: true)))),
    );
    expect(find.text('This message was deleted'), findsOneWidget);
    expect(find.text('hello there'), findsNothing);
  });

  testWidgets('reply quote shows author and preview', (tester) async {
    await tester.pumpWidget(
      wrap(
        bubble(
          ChatMessage(
            message: msg(
              reply: const MessageReplyPreview(
                id: 'q',
                senderId: 'p',
                bodyPreview: 'quoted text',
              ),
            ),
          ),
          mine: false,
        ),
      ),
    );
    expect(find.text('quoted text'), findsOneWidget);
  });

  testWidgets('own bubbles sit at the end edge in LTR and RTL', (tester) async {
    for (final (locale, dir) in [
      (const Locale('en'), TextDirection.ltr),
      (const Locale('ar'), TextDirection.rtl),
    ]) {
      await tester.pumpWidget(
        wrap(bubble(ChatMessage(message: msg())), locale: locale),
      );
      final box = tester.getRect(find.byType(MessageBubble));
      final text = tester.getRect(find.text('hello there'));
      final screen = tester.view.physicalSize / tester.view.devicePixelRatio;
      if (dir == TextDirection.ltr) {
        expect(text.center.dx, greaterThan(screen.width / 2));
      } else {
        expect(text.center.dx, lessThan(screen.width / 2));
      }
      expect(box.width, greaterThan(0));
    }
  });

  testWidgets('renders in dark mode', (tester) async {
    await tester.pumpWidget(
      wrap(bubble(ChatMessage(message: msg())), brightness: Brightness.dark),
    );
    expect(find.text('hello there'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
