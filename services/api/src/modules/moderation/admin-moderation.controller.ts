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
import { AppealsService } from './appeals.service';
import { CasesService } from './cases.service';
import {
  ActionListQueryDto,
  AddNoteDto,
  AppealListQueryDto,
  AssignCaseDto,
  CaseListQueryDto,
  ResolveAppealDto,
  ResolveCaseDto,
} from './dto/cases.dto';
import { CreateRuleDto, RuleListQueryDto, UpdateRuleDto } from './dto/rules.dto';
import { RulesService } from './rules/rules.service';

const actorOf = (user: AuthUser) => ({ id: user.id, role: user.role });

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/moderation')
export class AdminModerationController {
  constructor(
    private readonly cases: CasesService,
    private readonly appeals: AppealsService,
    private readonly rules: RulesService,
  ) {}

  @Get('cases')
  @RequirePermissions('moderation:review')
  @ApiOperation({ summary: 'Case queue' })
  listCases(@Query() query: CaseListQueryDto) {
    return this.cases.list(query);
  }

  @Get('cases/:id')
  @RequirePermissions('moderation:review')
  @ApiOperation({
    summary: 'Case detail: reports, automated flags (advisory), notes, actions, target preview',
  })
  caseDetail(@Param('id', ParseUUIDPipe) id: string) {
    return this.cases.detail(id);
  }

  @Post('cases/:id/assign')
  @HttpCode(200)
  @RequirePermissions('moderation:review')
  @ApiOperation({ summary: 'Assign the case to the caller' })
  assign(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() _dto: AssignCaseDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.cases.assign(actorOf(user), id, meta);
  }

  @Post('cases/:id/notes')
  @RequirePermissions('moderation:review')
  @ApiOperation({ summary: 'Add an internal note' })
  addNote(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddNoteDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.cases.addNote(actorOf(user), id, dto, meta);
  }

  @Post('cases/:id/resolve')
  @HttpCode(200)
  @RequirePermissions('moderation:review')
  @ApiOperation({
    summary: 'Resolve the case (optionally removing content / warning / suspending / banning)',
  })
  resolve(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveCaseDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.cases.resolve(actorOf(user), id, dto, meta);
  }

  @Get('actions')
  @RequirePermissions('moderation:review')
  @ApiOperation({ summary: 'Immutable moderation action history' })
  actions(@Query() query: ActionListQueryDto) {
    return this.cases.listActions(query);
  }

  @Get('rules')
  @RequirePermissions('moderation:rules')
  @ApiOperation({ summary: 'List automatic moderation rules' })
  listRules(@Query() query: RuleListQueryDto) {
    return this.rules.list(query);
  }

  @Post('rules')
  @RequirePermissions('moderation:rules')
  @ApiOperation({ summary: 'Create a moderation rule' })
  createRule(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateRuleDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.rules.create(actorOf(user), dto, meta);
  }

  @Patch('rules/:id')
  @RequirePermissions('moderation:rules')
  @ApiOperation({ summary: 'Update a moderation rule' })
  updateRule(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRuleDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.rules.update(actorOf(user), id, dto, meta);
  }

  @Delete('rules/:id')
  @HttpCode(204)
  @RequirePermissions('moderation:rules')
  @ApiOperation({ summary: 'Delete a moderation rule' })
  async deleteRule(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ClientMeta() meta: RequestMetadata,
  ): Promise<void> {
    await this.rules.remove(actorOf(user), id, meta);
  }

  @Get('appeals')
  @RequirePermissions('moderation:review')
  @ApiOperation({ summary: 'Appeal queue' })
  listAppeals(@Query() query: AppealListQueryDto) {
    return this.appeals.list(query);
  }

  @Post('appeals/:id/resolve')
  @HttpCode(200)
  @RequirePermissions('moderation:review')
  @ApiOperation({ summary: 'Resolve an appeal (reviewer ≠ original moderator when possible)' })
  resolveAppeal(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveAppealDto,
    @ClientMeta() meta: RequestMetadata,
  ) {
    return this.appeals.resolve(actorOf(user), id, dto, meta);
  }
}
