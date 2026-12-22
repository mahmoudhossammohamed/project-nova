import { Global, Module } from '@nestjs/common';
import { MetricsModule } from '../metrics/metrics.module';
import { SecurityEventsService } from './security-events.service';

@Global()
@Module({
  imports: [MetricsModule],
  providers: [SecurityEventsService],
  exports: [SecurityEventsService],
})
export class SecurityModule {}
