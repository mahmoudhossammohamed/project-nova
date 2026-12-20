import { Global, Module } from '@nestjs/common';
import { REPORTS_PORT } from '../../common/ports';
import { AuthModule } from '../auth/auth.module';
import { AdminModerationController } from './admin-moderation.controller';
import { AppealsService } from './appeals.service';
import { CaseCoreService } from './case-core.service';
import { CasesService } from './cases.service';
import { ContentScreeningService } from './content-screening.service';
import { EnforcementService } from './enforcement.service';
import { MeModerationController } from './me-moderation.controller';
import { ModerationViewsService } from './moderation-views.service';
import {
  COPYRIGHT_INTAKE_PROVIDER,
  MEDIA_MODERATION_PROVIDER,
  NoopCopyrightIntakeProvider,
  NoopMediaModerationProvider,
  NoopSpamDetectionProvider,
  NoopTextModerationProvider,
  SPAM_DETECTION_PROVIDER,
  TEXT_MODERATION_PROVIDER,
} from './providers/moderation-providers';
import { ReportsService } from './reports.service';
import { RulesService } from './rules/rules.service';
import { UserNoticeService } from './user-notice.service';

/**
 * Moderation: report intake (`REPORTS_PORT`), cases, rules + screening hook, appeals, enforcement of
 * user/content sanctions (used by the `admin` module too). Global so content modules can inject
 * `ContentScreeningService` without wiring. See docs/architecture/MODERATION.md.
 */
@Global()
@Module({
  imports: [AuthModule],
  controllers: [MeModerationController, AdminModerationController],
  providers: [
    CaseCoreService,
    EnforcementService,
    UserNoticeService,
    ModerationViewsService,
    RulesService,
    ContentScreeningService,
    ReportsService,
    CasesService,
    AppealsService,
    { provide: REPORTS_PORT, useExisting: ReportsService },
    { provide: TEXT_MODERATION_PROVIDER, useClass: NoopTextModerationProvider },
    { provide: MEDIA_MODERATION_PROVIDER, useClass: NoopMediaModerationProvider },
    { provide: SPAM_DETECTION_PROVIDER, useClass: NoopSpamDetectionProvider },
    { provide: COPYRIGHT_INTAKE_PROVIDER, useClass: NoopCopyrightIntakeProvider },
  ],
  exports: [
    ContentScreeningService,
    EnforcementService,
    ModerationViewsService,
    CaseCoreService,
    UserNoticeService,
    REPORTS_PORT,
    RulesService,
  ],
})
export class ModerationModule {}
