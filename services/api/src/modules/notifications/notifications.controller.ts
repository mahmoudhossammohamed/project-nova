import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/auth';
import { ApiCursorPageResponse, ApiErrorResponse } from '../../common/swagger';
import {
  ListNotificationsQueryDto,
  NotificationPreferencesDto,
  NotificationViewDto,
  UnreadCountDto,
  UpdateNotificationPreferencesDto,
} from './dto/notification.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@Controller()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications')
  @ApiOperation({ summary: 'My notifications (newest first)' })
  @ApiCursorPageResponse(NotificationViewDto)
  list(@CurrentUser('id') userId: string, @Query() query: ListNotificationsQueryDto) {
    return this.notifications.list(userId, query);
  }

  @Get('notifications/unread-count')
  @ApiOperation({ summary: 'Number of unread notifications' })
  @ApiOkResponse({ type: UnreadCountDto })
  async unreadCount(@CurrentUser('id') userId: string): Promise<UnreadCountDto> {
    return { count: await this.notifications.unreadCount(userId) };
  }

  @Post('notifications/read-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Mark every notification as read' })
  @ApiNoContentResponse()
  markAllRead(@CurrentUser('id') userId: string): Promise<void> {
    return this.notifications.markAllRead(userId);
  }

  @Post('notifications/:id/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Mark a notification as read (idempotent)' })
  @ApiNoContentResponse()
  @ApiErrorResponse(404, 'Unknown notification (or not yours)')
  markRead(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.notifications.markRead(userId, id);
  }

  @Delete('notifications/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a notification' })
  @ApiNoContentResponse()
  @ApiErrorResponse(404, 'Unknown notification (or not yours)')
  remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.notifications.remove(userId, id);
  }

  @Get('me/notification-preferences')
  @ApiOperation({ summary: 'Notification preferences per group (in-app / push)' })
  @ApiOkResponse({ type: NotificationPreferencesDto })
  getPreferences(@CurrentUser('id') userId: string) {
    return this.notifications.getPreferences(userId);
  }

  @Patch('me/notification-preferences')
  @ApiOperation({
    summary: 'Update notification preferences',
    description: 'Partial update merged per group and channel: `{ "likes": { "push": false } }`.',
  })
  @ApiOkResponse({ type: NotificationPreferencesDto })
  updatePreferences(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.notifications.updatePreferences(userId, dto);
  }
}
