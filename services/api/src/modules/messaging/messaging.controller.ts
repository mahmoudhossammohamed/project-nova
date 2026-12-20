import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/auth';
import { ApiCursorPageResponse, ApiErrorResponse } from '../../common/swagger';
import { ConversationsService } from './conversations.service';
import {
  ConversationViewDto,
  DeleteMessageQueryDto,
  ListConversationsQueryDto,
  MarkReadDto,
  MessagesQueryDto,
  MessageViewDto,
  ReadResultDto,
  SendMessageDto,
  StartConversationDto,
  UnreadTotalDto,
} from './dto/messaging.dto';
import { MessagesService } from './messages.service';

@ApiTags('Messaging')
@Controller()
export class MessagingController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly messages: MessagesService,
  ) {}

  @Get('conversations')
  @ApiOperation({ summary: 'My conversations (hidden ones excluded), newest activity first' })
  @ApiCursorPageResponse(ConversationViewDto)
  list(@CurrentUser('id') userId: string, @Query() query: ListConversationsQueryDto) {
    return this.conversations.list(userId, query);
  }

  @Post('conversations')
  @ApiOperation({ summary: 'Get or create the conversation with a user' })
  @ApiOkResponse({ type: ConversationViewDto })
  @ApiErrorResponse(403, 'MESSAGING_NOT_ALLOWED – blocked, or the user does not accept messages')
  start(@CurrentUser('id') userId: string, @Body() dto: StartConversationDto) {
    return this.conversations.getOrCreate(userId, dto.userId);
  }

  // Declared before `conversations/:id` so the literal path wins.
  @Get('conversations/unread-count')
  @ApiOperation({ summary: 'Total number of unread messages' })
  @ApiOkResponse({ type: UnreadTotalDto })
  async unreadCount(@CurrentUser('id') userId: string): Promise<UnreadTotalDto> {
    return { count: await this.conversations.unreadTotal(userId) };
  }

  @Get('conversations/:id')
  @ApiOperation({ summary: 'One of my conversations' })
  @ApiOkResponse({ type: ConversationViewDto })
  @ApiErrorResponse(404, 'Unknown conversation or not a participant')
  get(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.conversations.get(userId, id);
  }

  @Delete('conversations/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete for me: hide the conversation and clear my history' })
  @ApiNoContentResponse()
  remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.conversations.remove(userId, id);
  }

  @Get('conversations/:id/messages')
  @ApiOperation({ summary: 'Message history, newest first' })
  @ApiCursorPageResponse(MessageViewDto)
  history(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: MessagesQueryDto,
  ) {
    return this.messages.history(userId, id, query);
  }

  @Post('conversations/:id/messages')
  @ApiOperation({
    summary: 'Send a message (REST fallback of `message:send`)',
    description: 'Idempotent per `clientMessageId`: a replay returns the stored message with 201.',
  })
  @ApiOkResponse({ type: MessageViewDto })
  @ApiErrorResponse(403, 'MESSAGING_NOT_ALLOWED')
  async send(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMessageDto,
  ): Promise<MessageViewDto> {
    return (await this.messages.send(userId, id, dto)).message;
  }

  @Post('conversations/:id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark messages as read (emits read receipts)' })
  @ApiOkResponse({ type: ReadResultDto })
  read(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkReadDto,
  ) {
    return this.messages.markRead(userId, id, dto.upToMessageId);
  }

  @Delete('messages/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a message',
    description:
      '`scope=me` hides it for me only; `scope=everyone` (sender only, within 48 h) leaves a tombstone.',
  })
  @ApiNoContentResponse()
  @ApiErrorResponse(403, 'MESSAGE_NOT_DELETABLE')
  deleteMessage(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: DeleteMessageQueryDto,
  ) {
    return this.messages.remove(userId, id, query.scope);
  }
}
