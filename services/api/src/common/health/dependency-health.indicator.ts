import { Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { PrismaService } from '../../database';
import { RedisService } from '../redis/redis.service';

/** Terminus indicators for the readiness probe. */
@Injectable()
export class DependencyHealthIndicator {
  constructor(
    private readonly indicators: HealthIndicatorService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  database() {
    return this.indicators
      .check('database')
      .attempt(() => this.prisma.ping())
      .withTimeout('3s');
  }

  redisCheck() {
    return this.indicators
      .check('redis')
      .attempt(() => this.redis.ping())
      .withTimeout('3s');
  }
}
