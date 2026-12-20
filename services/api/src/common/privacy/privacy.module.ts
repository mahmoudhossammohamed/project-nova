import { Global, Module } from '@nestjs/common';
import { RelationshipsService } from './relationships.service';
import { VisibilityService } from './visibility.service';

@Global()
@Module({
  providers: [RelationshipsService, VisibilityService],
  exports: [RelationshipsService, VisibilityService],
})
export class PrivacyModule {}
