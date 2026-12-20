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
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, OptionalAuth } from '../../common/auth';
import { CursorPageQueryDto } from '../../common/pagination';
import { ProfileViewDto } from '../../common/presenters';
import { ApiCursorPageResponse, ApiErrorResponse } from '../../common/swagger';
import { ProjectViewDto } from '../projects';
import {
  CreatePortfolioLinkDto,
  PortfolioLinkDto,
  PortfolioViewDto,
  UpdatePortfolioLinkDto,
} from './dto/profile.dto';
import { ProfilesService } from './profiles.service';

/** Placeholder schema: `VideoView` is owned by the `videos` module (contract §2). */
class VideoViewRefDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
}

@ApiTags('Profiles')
@Controller()
export class ProfilesController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get('users/:idOrUsername')
  @OptionalAuth()
  @ApiOperation({
    summary: 'Get a profile by id or username',
    description:
      'Private accounts expose header information only (`canViewContent=false`) unless the viewer follows them. ' +
      'Suspended, banned, deleted and blocked users answer 404.',
  })
  @ApiOkResponse({ type: ProfileViewDto })
  @ApiErrorResponse(404, 'User not found or not visible')
  get(@Param('idOrUsername') idOrUsername: string, @CurrentUser('id') viewerId?: string) {
    return this.profiles.getProfile(idOrUsername, viewerId ?? null);
  }

  @Get('users/:id/videos')
  @OptionalAuth()
  @ApiOperation({ summary: "A user's published videos the viewer may see" })
  @ApiCursorPageResponse(VideoViewRefDto)
  @ApiErrorResponse(403, '`PRIVATE_ACCOUNT`')
  @ApiErrorResponse(404, 'User not found or not visible')
  videos(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: CursorPageQueryDto,
    @CurrentUser('id') viewerId?: string,
  ) {
    return this.profiles.listVideos(id, viewerId ?? null, query);
  }

  @Get('users/:id/projects')
  @OptionalAuth()
  @ApiOperation({ summary: "A user's projects the viewer may see (newest first)" })
  @ApiCursorPageResponse(ProjectViewDto)
  @ApiErrorResponse(403, '`PRIVATE_ACCOUNT`')
  @ApiErrorResponse(404, 'User not found or not visible')
  projects(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: CursorPageQueryDto,
    @CurrentUser('id') viewerId?: string,
  ) {
    return this.profiles.listProjects(id, viewerId ?? null, query);
  }

  @Get('users/:id/portfolio')
  @OptionalAuth()
  @ApiOperation({ summary: 'Portfolio links and featured projects' })
  @ApiOkResponse({ type: PortfolioViewDto })
  @ApiErrorResponse(403, '`PRIVATE_ACCOUNT`')
  @ApiErrorResponse(404, 'User not found or not visible')
  portfolio(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('id') viewerId?: string) {
    return this.profiles.getPortfolio(id, viewerId ?? null);
  }

  @Get('me/saved')
  @ApiOperation({ summary: 'Videos I saved (private, newest save first)' })
  @ApiCursorPageResponse(VideoViewRefDto)
  saved(@CurrentUser('id') userId: string, @Query() query: CursorPageQueryDto) {
    return this.profiles.listSaved(userId, query);
  }

  @Get('me/liked')
  @ApiOperation({ summary: 'Videos I liked (private, newest like first)' })
  @ApiCursorPageResponse(VideoViewRefDto)
  liked(@CurrentUser('id') userId: string, @Query() query: CursorPageQueryDto) {
    return this.profiles.listLiked(userId, query);
  }

  @Get('me/drafts')
  @ApiOperation({ summary: 'My unpublished videos' })
  @ApiCursorPageResponse(VideoViewRefDto)
  drafts(@CurrentUser('id') userId: string, @Query() query: CursorPageQueryDto) {
    return this.profiles.listDrafts(userId, query);
  }

  @Get('me/portfolio-links')
  @ApiOperation({ summary: 'My portfolio links (plain array, max 20)' })
  @ApiOkResponse({ type: [PortfolioLinkDto] })
  links(@CurrentUser('id') userId: string) {
    return this.profiles.listLinks(userId);
  }

  @Post('me/portfolio-links')
  @ApiOperation({ summary: 'Add a portfolio link' })
  @ApiCreatedResponse({ type: PortfolioLinkDto })
  @ApiErrorResponse(400, 'Validation failed or link limit reached')
  createLink(@CurrentUser('id') userId: string, @Body() dto: CreatePortfolioLinkDto) {
    return this.profiles.createLink(userId, dto);
  }

  @Patch('me/portfolio-links/:id')
  @ApiOperation({ summary: 'Update a portfolio link' })
  @ApiOkResponse({ type: PortfolioLinkDto })
  @ApiErrorResponse(404, 'Link not found')
  updateLink(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePortfolioLinkDto,
  ) {
    return this.profiles.updateLink(userId, id, dto);
  }

  @Delete('me/portfolio-links/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a portfolio link' })
  @ApiNoContentResponse()
  @ApiErrorResponse(404, 'Link not found')
  deleteLink(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.profiles.deleteLink(userId, id);
  }
}
