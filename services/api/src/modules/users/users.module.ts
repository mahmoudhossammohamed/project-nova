import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AccountPurgeService } from './account-purge.service';
import { DataExportService } from './data-export.service';
import { MeController } from './me.controller';
import { MeService } from './me.service';
import { DeleteExpiredAccountsTask, PruneExpiredTokensTask } from './tasks/users.tasks';

@Module({
  imports: [AuthModule],
  controllers: [MeController],
  providers: [
    MeService,
    DataExportService,
    AccountPurgeService,
    DeleteExpiredAccountsTask,
    PruneExpiredTokensTask,
  ],
  exports: [MeService, AccountPurgeService],
})
export class UsersModule {}
