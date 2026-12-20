import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowRestricted, CurrentUser } from '../../common/auth';
import { CursorPageQueryDto } from '../../common/pagination';
import { AppealsService } from './appeals.service';
import { CreateAppealDto } from './dto/cases.dto';

/** User-facing moderation surface; reachable by restricted (suspended/banned) accounts. */
@ApiTags('moderation')
@ApiBearerAuth()
@Controller()
export class MeModerationController {
  constructor(private readonly appeals: AppealsService) {}

  @Get('me/moderation')
  @AllowRestricted()
  @ApiOperation({ summary: 'Decisions taken against me or my content (with appeal state)' })
  decisions(@CurrentUser('id') userId: string, @Query() query: CursorPageQueryDto) {
    return this.appeals.listDecisions(userId, query);
  }

  @Post('me/appeals')
  @AllowRestricted()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Appeal a moderation decision (one appeal per decision, within 30 days)',
  })
  create(@CurrentUser('id') userId: string, @Body() dto: CreateAppealDto) {
    return this.appeals.create(userId, dto);
  }

  @Get('me/appeals')
  @AllowRestricted()
  @ApiOperation({ summary: 'My appeals' })
  mine(@CurrentUser('id') userId: string, @Query() query: CursorPageQueryDto) {
    return this.appeals.listMine(userId, query);
  }
}
