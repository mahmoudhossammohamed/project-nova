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
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser, OptionalAuth, type AuthUser } from '../../common/auth';
import { CursorPageQueryDto } from '../../common/pagination';
import { FeaturePortsService, ReportCreatedDto, ReportInputDto } from '../../common/ports';
import { ApiCursorPageResponse, ApiErrorResponse } from '../../common/swagger';
import { ReportTargetType } from '../../generated/prisma/client';
import { CommentsService } from './comments.service';
import {
  CommentLikeResultDto,
  CommentListQueryDto,
  CommentViewDto,
  CreateCommentDto,
} from './dto/comment.dto';
import { ThrottlePreset } from '../../common/throttling';

@ApiTags('Comments')
@Controller()
export class CommentsController {
  constructor(
    private readonly comments: CommentsService,
    private readonly ports: FeaturePortsService,
  ) {}

  @Get('videos/:videoId/comments')
  @OptionalAuth()
  @ApiOperation({
    summary: 'List top-level comments of a video',
    description:
      'Sort `top` (likes, default) or `new`. Removed comments that still have replies are returned as ' +
      'tombstones (`isRemoved`, empty body).',
  })
  @ApiCursorPageResponse(CommentViewDto)
  @ApiErrorResponse(404, 'Video not found or not visible')
  list(
    @Param('videoId', ParseUUIDPipe) videoId: string,
    @Query() query: CommentListQueryDto,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.comments.listForVideo(videoId, query, user ?? null);
  }

  @Post('videos/:videoId/comments')
  @ApiOperation({
    summary: 'Comment on a video or reply to a comment',
    description:
      'Max depth is 1: replying to a reply attaches to the top-level comment and sets `replyTo`.',
  })
  @ApiCreatedResponse({ type: CommentViewDto })
  @ApiErrorResponse(403, 'Comments are disabled')
  @ApiErrorResponse(404, 'Video or parent comment not found')
  create(
    @Param('videoId', ParseUUIDPipe) videoId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateCommentDto,
  ): Promise<CommentViewDto> {
    return this.comments.create(videoId, user, dto);
  }

  @Get('comments/:id/replies')
  @OptionalAuth()
  @ApiOperation({ summary: 'List replies of a top-level comment (oldest first)' })
  @ApiCursorPageResponse(CommentViewDto)
  @ApiErrorResponse(404, 'Comment not found or not visible')
  replies(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: CursorPageQueryDto,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.comments.listReplies(id, query, user ?? null);
  }

  @Delete('comments/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a comment (author, video owner or moderator)' })
  @ApiNoContentResponse()
  @ApiErrorResponse(403, 'Not allowed to delete this comment')
  @ApiErrorResponse(404, 'Comment not found')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ): Promise<void> {
    return this.comments.remove(id, user, { ip: req.ip, userAgent: req.get('user-agent') });
  }

  @Post('comments/:id/like')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Like a comment (idempotent)' })
  @ApiOkResponse({ type: CommentLikeResultDto })
  @ApiErrorResponse(404, 'Comment not found or not visible')
  like(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('id') userId: string) {
    return this.comments.like(id, userId);
  }

  @Delete('comments/:id/like')
  @ApiOperation({ summary: 'Remove the like from a comment (idempotent)' })
  @ApiOkResponse({ type: CommentLikeResultDto })
  @ApiErrorResponse(404, 'Comment not found or not visible')
  unlike(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('id') userId: string) {
    return this.comments.unlike(id, userId);
  }

  @ThrottlePreset('report')
  @Post('comments/:id/report')
  @ApiOperation({ summary: 'Report a comment' })
  @ApiCreatedResponse({ type: ReportCreatedDto })
  @ApiErrorResponse(404, 'Comment not found or not visible')
  @ApiErrorResponse(409, '`ALREADY_REPORTED`')
  async report(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
    @Body() dto: ReportInputDto,
  ): Promise<ReportCreatedDto> {
    const { authorId } = await this.comments.findReportable(id, userId);
    return this.ports.submitReport({
      reporterId: userId,
      targetType: ReportTargetType.COMMENT,
      targetId: id,
      targetUserId: authorId,
      reason: dto.reason,
      details: dto.details ?? null,
    });
  }
}
