import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MediaModule } from '../media/media.module';
import { AdminContentController } from './admin-content.controller';
import { AdminContentService } from './admin-content.service';
import { AdminSystemController } from './admin-system.controller';
import { AdminSystemService } from './admin-system.service';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';
import { VerificationController } from './verification.controller';
import { VerificationService } from './verification.service';
import { ExpireVerificationsTask, PurgeVerificationEvidenceTask } from './verification.tasks';

/** Staff API (`/admin/*`) and the user-side verification flow (`/me/verification`). */
@Module({
  imports: [AuthModule, MediaModule],
  controllers: [
    AdminUsersController,
    AdminContentController,
    AdminSystemController,
    VerificationController,
  ],
  providers: [
    AdminUsersService,
    AdminContentService,
    AdminSystemService,
    VerificationService,
    ExpireVerificationsTask,
    PurgeVerificationEvidenceTask,
  ],
})
export class AdminModule {}
