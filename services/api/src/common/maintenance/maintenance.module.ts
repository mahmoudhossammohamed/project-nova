import { Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { MaintenanceProcessor, MaintenanceScheduler } from './maintenance.scheduler';
import { MaintenanceService } from './maintenance.service';

@Global()
@Module({
  imports: [DiscoveryModule],
  providers: [MaintenanceService, MaintenanceScheduler, MaintenanceProcessor],
  exports: [MaintenanceService],
})
export class MaintenanceModule {}
