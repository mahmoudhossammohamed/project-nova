import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser, OptionalAuth } from '../../common/auth';
import { RequestLocale, type Locale } from '../../common/http/locale';
import { ReportCreatedDto, ReportInputDto } from '../../common/ports/report.dto';
import { ApiErrorResponse } from '../../common/swagger';
import { ThrottlePreset } from '../../common/throttling';
import { UploadTargetDto } from '../media/dto/upload.dto';
import {
  CreateVideoDto,
  CreateVideoResponseDto,
  LikeStateDto,
  NotInterestedStateDto,
  SaveStateDto,
  ShareResultDto,
  ShareVideoDto,
  UpdateVideoDto,
  VideoIdParamDto,
  VideoStatusDto,
  VideoViewEventDto,
} from './dto/video.dto';
import { VideoViewDto } from './dto/video-views.dto';
import { VideoInteractionsService } from './video-interactions.service';
import { VideosService } from './videos.service';

@ApiTags('Videos')
@ApiBearerAuth()
@Controller('videos')
export class VideosController {
  constructor(
    private readonly videos: VideosService,
    private readonly interactions: VideoInteractionsService,
  ) {}

  @ThrottlePreset('sensitive')
  @Post()
  @ApiOperation({
    summary: 'Create a video draft and get the upload target',
    description:
      'Creates a `PENDING_UPLOAD` draft. `PUT` the file to `upload.url`, then call `POST /videos/:id/upload-complete`. ' +
      '`#hashtags` in the caption are indexed. With `publish: true` the video is published automatically once processing finished.',
  })
  @ApiCreatedResponse({ type: CreateVideoResponseDto })
  @ApiErrorResponse(413, '`PAYLOAD_TOO_LARGE`')
  @ApiErrorResponse(415, '`UNSUPPORTED_MEDIA_TYPE`')
  create(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateVideoDto,
    @RequestLocale() locale: Locale,
  ): Promise<CreateVideoResponseDto> {
    return this.videos.create(userId, dto, locale);
  }

  @Post(':id/upload-url')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Fresh upload target (retry after the previous one expired)' })
  @ApiOkResponse({ type: UploadTargetDto })
  @ApiErrorResponse(404, 'Unknown video or not the owner')
  @ApiErrorResponse(409, 'The video was already uploaded')
  uploadUrl(
    @CurrentUser('id') userId: string,
    @Param() { id }: VideoIdParamDto,
  ): Promise<UploadTargetDto> {
    return this.videos.refreshUploadTarget(userId, id);
  }

  @Post(':id/upload-complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confirm the upload and start processing',
    description:
      'HEAD-verifies the object (size, magic bytes), moves the video to `UPLOADED` and enqueues `process-video`. ' +
      'Idempotent; a `FAILED` video can be retried with the same call.',
  })
  @ApiOkResponse({ type: VideoViewDto })
  @ApiErrorResponse(400, '`UPLOAD_INVALID`')
  @ApiErrorResponse(409, '`UPLOAD_NOT_COMPLETE`')
  @ApiErrorResponse(410, '`UPLOAD_EXPIRED`')
  uploadComplete(
    @CurrentUser('id') userId: string,
    @Param() { id }: VideoIdParamDto,
    @RequestLocale() locale: Locale,
  ): Promise<VideoViewDto> {
    return this.videos.completeUpload(userId, id, locale);
  }

  @Get(':id/status')
  @ApiOperation({ summary: 'Processing status and progress (owner)' })
  @ApiOkResponse({ type: VideoStatusDto })
  @ApiErrorResponse(404, 'Unknown video or not the owner')
  status(
    @CurrentUser('id') userId: string,
    @Param() { id }: VideoIdParamDto,
  ): Promise<VideoStatusDto> {
    return this.videos.status(userId, id);
  }

  @OptionalAuth()
  @Get(':id')
  @ApiOperation({
    summary: 'Get a video',
    description:
      'Visibility, blocks, private accounts and moderation are enforced; the owner also sees drafts and processing state.',
  })
  @ApiOkResponse({ type: VideoViewDto })
  @ApiErrorResponse(404, 'Not found or not visible to the caller')
  get(
    @CurrentUser('id') userId: string | undefined,
    @Param() { id }: VideoIdParamDto,
    @RequestLocale() locale: Locale,
  ): Promise<VideoViewDto> {
    return this.videos.get(userId ?? null, id, locale);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Edit caption, hashtags, category, visibility, comments flag or cover (owner)',
  })
  @ApiOkResponse({ type: VideoViewDto })
  @ApiErrorResponse(404, 'Unknown video or not the owner')
  update(
    @CurrentUser('id') userId: string,
    @Param() { id }: VideoIdParamDto,
    @Body() dto: UpdateVideoDto,
    @RequestLocale() locale: Locale,
  ): Promise<VideoViewDto> {
    return this.videos.update(userId, id, dto, locale);
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Publish (owner)',
    description:
      'Publishes a `READY` video; while it is still processing the request is remembered (`publishRequested`) and ' +
      'the video is published automatically when processing finishes. Idempotent.',
  })
  @ApiOkResponse({ type: VideoViewDto })
  @ApiErrorResponse(404, 'Unknown video or not the owner')
  @ApiErrorResponse(409, '`VIDEO_NOT_READY` – processing failed')
  publish(
    @CurrentUser('id') userId: string,
    @Param() { id }: VideoIdParamDto,
    @RequestLocale() locale: Locale,
  ): Promise<VideoViewDto> {
    return this.videos.publish(userId, id, locale);
  }

  @Post(':id/unpublish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Unpublish (back to draft, owner); also cancels a pending auto-publish',
  })
  @ApiOkResponse({ type: VideoViewDto })
  @ApiErrorResponse(404, 'Unknown video or not the owner')
  unpublish(
    @CurrentUser('id') userId: string,
    @Param() { id }: VideoIdParamDto,
    @RequestLocale() locale: Locale,
  ): Promise<VideoViewDto> {
    return this.videos.unpublish(userId, id, locale);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Soft-delete a video (owner)' })
  @ApiNoContentResponse()
  @ApiErrorResponse(404, 'Unknown video or not the owner')
  async remove(@CurrentUser('id') userId: string, @Param() { id }: VideoIdParamDto): Promise<void> {
    await this.videos.remove(userId, id);
  }

  @OptionalAuth()
  @Post(':id/views')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Report a view',
    description:
      "Deduplicated per viewer/video for 30 minutes; the owner's own views are not counted.",
  })
  @ApiNoContentResponse()
  @ApiErrorResponse(404, 'Not found or not visible')
  async view(
    @CurrentUser('id') userId: string | undefined,
    @Param() { id }: VideoIdParamDto,
    @Body() body: VideoViewEventDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.interactions.recordView(userId ?? null, id, body, req.ip);
  }

  @Post(':id/like')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Like (idempotent)' })
  @ApiOkResponse({ type: LikeStateDto })
  @ApiErrorResponse(404, 'Not found or not visible')
  like(@CurrentUser('id') userId: string, @Param() { id }: VideoIdParamDto): Promise<LikeStateDto> {
    return this.interactions.like(userId, id);
  }

  @Delete(':id/like')
  @ApiOperation({ summary: 'Remove a like (idempotent)' })
  @ApiOkResponse({ type: LikeStateDto })
  @ApiErrorResponse(404, 'Not found or not visible')
  unlike(
    @CurrentUser('id') userId: string,
    @Param() { id }: VideoIdParamDto,
  ): Promise<LikeStateDto> {
    return this.interactions.unlike(userId, id);
  }

  @Post(':id/save')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Save / bookmark (idempotent)' })
  @ApiOkResponse({ type: SaveStateDto })
  @ApiErrorResponse(404, 'Not found or not visible')
  save(@CurrentUser('id') userId: string, @Param() { id }: VideoIdParamDto): Promise<SaveStateDto> {
    return this.interactions.save(userId, id);
  }

  @Delete(':id/save')
  @ApiOperation({ summary: 'Remove a save (idempotent)' })
  @ApiOkResponse({ type: SaveStateDto })
  @ApiErrorResponse(404, 'Not found or not visible')
  unsave(
    @CurrentUser('id') userId: string,
    @Param() { id }: VideoIdParamDto,
  ): Promise<SaveStateDto> {
    return this.interactions.unsave(userId, id);
  }

  @Post(':id/not-interested')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Hide from For You and down-rank similar content (idempotent)',
  })
  @ApiOkResponse({ type: NotInterestedStateDto })
  @ApiErrorResponse(404, 'Not found or not visible')
  notInterested(
    @CurrentUser('id') userId: string,
    @Param() { id }: VideoIdParamDto,
  ): Promise<NotInterestedStateDto> {
    return this.interactions.notInterested(userId, id);
  }

  @Delete(':id/not-interested')
  @ApiOperation({ summary: 'Undo "not interested" (idempotent)' })
  @ApiOkResponse({ type: NotInterestedStateDto })
  undoNotInterested(
    @CurrentUser('id') userId: string,
    @Param() { id }: VideoIdParamDto,
  ): Promise<NotInterestedStateDto> {
    return this.interactions.undoNotInterested(userId, id);
  }

  @OptionalAuth()
  @Post(':id/share')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record a share and get the share URL' })
  @ApiOkResponse({ type: ShareResultDto })
  @ApiErrorResponse(404, 'Not found or not visible')
  share(
    @CurrentUser('id') userId: string | undefined,
    @Param() { id }: VideoIdParamDto,
    @Body() body: ShareVideoDto,
  ): Promise<ShareResultDto> {
    return this.interactions.share(userId ?? null, id, body.channel);
  }

  @ThrottlePreset('report')
  @Post(':id/report')
  @ApiOperation({ summary: 'Report a video' })
  @ApiCreatedResponse({ type: ReportCreatedDto })
  @ApiErrorResponse(404, 'Not found or not visible')
  @ApiErrorResponse(409, '`ALREADY_REPORTED`')
  report(
    @CurrentUser('id') userId: string,
    @Param() { id }: VideoIdParamDto,
    @Body() dto: ReportInputDto,
  ): Promise<ReportCreatedDto> {
    return this.interactions.report(userId, id, dto);
  }
}
