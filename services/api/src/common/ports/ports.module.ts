import { Global, Module } from '@nestjs/common';
import { FeaturePortsService } from './feature-ports.service';

@Global()
@Module({ providers: [FeaturePortsService], exports: [FeaturePortsService] })
export class FeaturePortsModule {}
