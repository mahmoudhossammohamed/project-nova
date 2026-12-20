import { Module } from '@nestjs/common';
import { AdminAnalyticsService } from './admin-analytics.service';
import { AdminAnalyticsController, CreatorAnalyticsController } from './analytics.controller';
import { CreatorAnalyticsService } from './creator-analytics.service';

/** Creator analytics (`/analytics/*`) and admin dashboard aggregates (`/admin/dashboard`, `/admin/analytics/*`). */
@Module({
  controllers: [CreatorAnalyticsController, AdminAnalyticsController],
  providers: [CreatorAnalyticsService, AdminAnalyticsService],
})
export class AnalyticsModule {}
