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
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, OptionalAuth } from '../../common/auth';
import { FeaturePortsService, ReportCreatedDto, ReportInputDto } from '../../common/ports';
import { ApiErrorResponse } from '../../common/swagger';
import { ReportTargetType } from '../../generated/prisma/client';
import {
  CreateProjectDto,
  ProjectLikeResultDto,
  ProjectViewDto,
  UpdateProjectDto,
} from './dto/project.dto';
import { ProjectsService } from './projects.service';
import { ThrottlePreset } from '../../common/throttling';

@ApiTags('Projects')
@Controller()
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly ports: FeaturePortsService,
  ) {}

  @Post('me/projects')
  @ApiOperation({
    summary: 'Create a project',
    description: 'Images are completed `PROJECT_IMAGE` uploads; videos must be your own.',
  })
  @ApiCreatedResponse({ type: ProjectViewDto })
  @ApiErrorResponse(400, 'Validation failed, wrong upload purpose or foreign `videoIds`')
  @ApiErrorResponse(404, 'Unknown upload')
  @ApiErrorResponse(409, '`UPLOAD_NOT_COMPLETE`')
  create(@CurrentUser('id') userId: string, @Body() dto: CreateProjectDto) {
    return this.projects.create(userId, dto);
  }

  @Get('projects/:id')
  @OptionalAuth()
  @ApiOperation({ summary: 'Get a project' })
  @ApiOkResponse({ type: ProjectViewDto })
  @ApiErrorResponse(404, 'Project not found or not visible')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('id') userId?: string) {
    return this.projects.get(id, userId ?? null);
  }

  @Patch('projects/:id')
  @ApiOperation({
    summary: 'Update a project (owner)',
    description: '`imageUploadIds` and `videoIds` replace the whole list when present.',
  })
  @ApiOkResponse({ type: ProjectViewDto })
  @ApiErrorResponse(403, 'Not the owner')
  @ApiErrorResponse(404, 'Project not found')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projects.update(id, userId, dto);
  }

  @Delete('projects/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a project (owner, soft delete)' })
  @ApiNoContentResponse()
  @ApiErrorResponse(403, 'Not the owner')
  @ApiErrorResponse(404, 'Project not found')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('id') userId: string) {
    return this.projects.remove(id, userId);
  }

  @Post('projects/:id/like')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Like a project (idempotent)' })
  @ApiOkResponse({ type: ProjectLikeResultDto })
  @ApiErrorResponse(404, 'Project not found')
  like(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('id') userId: string) {
    return this.projects.like(id, userId);
  }

  @Delete('projects/:id/like')
  @ApiOperation({ summary: 'Remove the like (idempotent)' })
  @ApiOkResponse({ type: ProjectLikeResultDto })
  @ApiErrorResponse(404, 'Project not found')
  unlike(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('id') userId: string) {
    return this.projects.unlike(id, userId);
  }

  @ThrottlePreset('report')
  @Post('projects/:id/report')
  @ApiOperation({ summary: 'Report a project' })
  @ApiCreatedResponse({ type: ReportCreatedDto })
  @ApiErrorResponse(404, 'Project not found')
  @ApiErrorResponse(409, '`ALREADY_REPORTED`')
  async report(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
    @Body() dto: ReportInputDto,
  ): Promise<ReportCreatedDto> {
    const project = await this.projects.findVisibleHead(id, userId);
    return this.ports.submitReport({
      reporterId: userId,
      targetType: ReportTargetType.PROJECT,
      targetId: id,
      targetUserId: project.ownerId,
      reason: dto.reason,
      details: dto.details ?? null,
    });
  }
}
