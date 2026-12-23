import { Global, Module } from '@nestjs/common';
import { EventsController } from './events.controller';
import { EventsProcessor } from './events.processor';
import { EventsService } from './events.service';
import { PruneAnalyticsEventsTask } from './tasks/prune-analytics-events.task';

/** Behavioural analytics events (`POST /events`, server-side emits, ingestion queue, retention). */
@Global()
@Module({
  controllers: [EventsController],
  providers: [EventsService, EventsProcessor, PruneAnalyticsEventsTask],
  exports: [EventsService],
})
export class EventsModule {}
