import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiAcceptedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, OptionalAuth } from '../../common/auth';
import { ApiErrorResponse } from '../../common/swagger';
import { EventBatchDto, EventBatchResultDto } from './dto/events.dto';
import { EventsService } from './events.service';

@ApiTags('Events')
@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @OptionalAuth()
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Submit a batch of client analytics events',
    description:
      'At most 50 events. Each event is validated independently; invalid ones are counted in ' +
      '`rejected` and must not be retried. Re-sending an accepted `eventId` is harmless (deduplicated). ' +
      'Only client-observable types are accepted; engagement events (likes, follows, …) are emitted by ' +
      'the server itself.',
  })
  @ApiAcceptedResponse({ type: EventBatchResultDto })
  @ApiErrorResponse(503, '`SERVICE_UNAVAILABLE` (retry the whole batch later)')
  ingest(
    @CurrentUser('id') userId: string | undefined,
    @Body() body: EventBatchDto,
  ): Promise<EventBatchResultDto> {
    return this.events.ingestClientBatch(
      userId ?? null,
      body.platform,
      body.appVersion ?? null,
      body.events,
    );
  }
}
