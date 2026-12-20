import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiHeader, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { StoryProcessingResult, VideoProcessingResult } from '@nova/shared-contracts';
import { Public } from '../../common/auth';
import { ApiErrorResponse } from '../../common/swagger';
import { StoriesService } from '../stories/stories.service';
import { VideoProcessingService, type CallbackOutcome } from '../videos/video-processing.service';
import {
  InternalIdParamDto,
  ProcessingProgressDto,
  ProcessingResultDto,
  StoryResultDto,
} from './dto/internal.dto';
import { InternalTokenGuard } from './internal-token.guard';

class CallbackAckDto {
  @ApiProperty({
    enum: ['applied', 'ignored'],
    description: '`ignored` = a repeated/late callback that changed nothing',
  })
  outcome!: CallbackOutcome;
}

const TOKEN_HEADER = ApiHeader({
  name: 'X-Internal-Token',
  required: true,
  description: 'Shared secret (`INTERNAL_API_TOKEN`), compared in constant time',
});

/**
 * Worker → API callbacks (contract §3.14). Not for clients: JWT authentication is bypassed and replaced by
 * `X-Internal-Token`. All handlers are idempotent; an optional `Idempotency-Key` header is accepted and
 * ignored because repeating a callback is naturally harmless. `404` = unknown entity, `410` = the video
 * was deleted (workers should drop the job).
 */
@ApiTags('Internal')
@Public()
@SkipThrottle()
@UseGuards(InternalTokenGuard)
@TOKEN_HEADER
@ApiErrorResponse(401, 'Missing or wrong `X-Internal-Token`')
@Controller('internal')
export class InternalController {
  constructor(
    private readonly processing: VideoProcessingService,
    private readonly stories: StoriesService,
  ) {}

  @Post('videos/:id/processing-progress')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Video worker progress (monotonic, 0–99 until the result arrives)' })
  @ApiOkResponse({ type: CallbackAckDto })
  @ApiErrorResponse(404, 'Unknown video')
  @ApiErrorResponse(410, 'The video was deleted')
  async progress(
    @Param() { id }: InternalIdParamDto,
    @Body() body: ProcessingProgressDto,
  ): Promise<CallbackAckDto> {
    return { outcome: await this.processing.progress(id, body) };
  }

  @Post('videos/:id/processing-result')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Video worker result',
    description:
      '`READY` stores the playback keys and publishes the video when `publishRequested` was set; `FAILED` records the error. ' +
      'Repeating a result changes nothing.',
  })
  @ApiOkResponse({ type: CallbackAckDto })
  @ApiErrorResponse(404, 'Unknown video')
  @ApiErrorResponse(410, 'The video was deleted')
  async videoResult(
    @Param() { id }: InternalIdParamDto,
    @Body() body: ProcessingResultDto,
    @Headers('idempotency-key') _idempotencyKey?: string,
  ): Promise<CallbackAckDto> {
    return { outcome: await this.processing.result(id, body as VideoProcessingResult) };
  }

  @Post('stories/:id/processing-result')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Story worker result (updates the story processing fields)' })
  @ApiOkResponse({ type: CallbackAckDto })
  @ApiErrorResponse(404, 'Unknown story')
  async storyResult(
    @Param() { id }: InternalIdParamDto,
    @Body() body: StoryResultDto,
  ): Promise<CallbackAckDto> {
    return {
      outcome: (await this.stories.applyProcessingResult(id, body as StoryProcessingResult))
        ? 'applied'
        : 'ignored',
    };
  }
}
