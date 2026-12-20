import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type AuthUser, CurrentUser, RequirePermissions } from '../../common/auth';
import { ClientMeta, type RequestMetadata } from '../../common/audit';
import { AdminContentService } from './admin-content.service';
import {
  AdminCommentListQueryDto,
  AdminHashtagListQueryDto,
  AdminVideoListQueryDto,
  CategoryListQueryDto,
  CreateCategoryDto,
  RemoveCommentDto,
  RemoveContentDto,
  SetHashtagBlockedDto,
  UpdateCategoryDto,
} from './dto/admin-content.dto';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
export class AdminContentController {
  constructor(private readonly content: AdminContentService) {}

  @Get('videos')
  @RequirePermissions('content:read')
  @ApiOperation({ summary: 'List videos (any state, incl. soft-deleted)' })
  videos(@Query() query: AdminVideoListQueryDto) {
    return this.content.listVideos(query);
  }

  @Get('videos/:id')
  @RequirePermissions('content:read')
  @ApiOperation({ summary: 'Video detail with signed playback URLs regardless of visibility' })
  video(@Param('id', ParseUUIDPipe) id: string) {
    return this.content.videoDetail(id);
  }

  @Post('videos/:id/remove')
  @HttpCode(200)
  @RequirePermissions('content:remove')
  @ApiOperation({ summary: 'Remove a video (moderationStatus REMOVED)' })
  removeVideo(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RemoveContentDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.content.removeVideo(actor, id, dto, meta);
  }

  @Post('videos/:id/restore')
  @HttpCode(200)
  @RequirePermissions('content:remove')
  @ApiOperation({ summary: 'Restore a removed video' })
  restoreVideo(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.content.restoreVideo(actor, id, meta);
  }

  @Post('videos/:id/reprocess')
  @HttpCode(200)
  @RequirePermissions('content:remove')
  @ApiOperation({ summary: 'Re-enqueue processing from the stored source' })
  reprocess(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.content.reprocessVideo(actor, id, meta);
  }

  @Get('comments')
  @RequirePermissions('content:read')
  @ApiOperation({ summary: 'List comments' })
  comments(@Query() query: AdminCommentListQueryDto) {
    return this.content.listComments(query);
  }

  @Post('comments/:id/remove')
  @HttpCode(200)
  @RequirePermissions('content:remove')
  @ApiOperation({ summary: 'Remove a comment' })
  removeComment(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RemoveCommentDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.content.removeComment(actor, id, dto, meta);
  }

  @Post('comments/:id/restore')
  @HttpCode(200)
  @RequirePermissions('content:remove')
  @ApiOperation({ summary: 'Restore a removed comment' })
  restoreComment(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.content.restoreComment(actor, id, meta);
  }

  @Get('categories')
  @RequirePermissions('categories:manage')
  @ApiOperation({ summary: 'List categories incl. inactive (default page size 50)' })
  categories(@Query() query: CategoryListQueryDto) {
    return this.content.listCategories(query);
  }

  @Post('categories')
  @RequirePermissions('categories:manage')
  @ApiOperation({ summary: 'Create a category' })
  createCategory(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateCategoryDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.content.createCategory(actor, dto, meta);
  }

  @Patch('categories/:id')
  @RequirePermissions('categories:manage')
  @ApiOperation({ summary: 'Update a category' })
  updateCategory(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.content.updateCategory(actor, id, dto, meta);
  }

  @Delete('categories/:id')
  @RequirePermissions('categories:manage')
  @ApiOperation({ summary: 'Delete a category (deactivated instead when videos use it)' })
  deleteCategory(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.content.deleteCategory(actor, id, meta);
  }

  @Get('hashtags')
  @RequirePermissions('content:read')
  @ApiOperation({ summary: 'List hashtags' })
  hashtags(@Query() query: AdminHashtagListQueryDto) {
    return this.content.listHashtags(query);
  }

  @Patch('hashtags/:id')
  @RequirePermissions('categories:manage')
  @ApiOperation({ summary: 'Block / unblock a hashtag' })
  setBlocked(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetHashtagBlockedDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.content.setHashtagBlocked(actor, id, dto.isBlocked, meta);
  }
}
