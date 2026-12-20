import {
  Controller,
  Get,
  Header,
  HttpStatus,
  ServiceUnavailableException,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ApiExtraModels, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HealthCheckService } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/auth.decorators';
import { ApiException } from '../errors/api-exception';
import { DependencyHealthIndicator } from './dependency-health.indicator';
import { HealthIndicatorStatusDto, LiveHealthDto, ReadyHealthDto } from './health.dto';

/** Unversioned and unprefixed: `/health/live`, `/health/ready` (see `configureApp`). */
@ApiTags('Health')
@ApiExtraModels(HealthIndicatorStatusDto)
@Controller({ path: 'health', version: VERSION_NEUTRAL })
@Public()
@SkipThrottle()
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly dependencies: DependencyHealthIndicator,
  ) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Liveness probe',
    description: 'Succeeds while the process can serve requests.',
  })
  @ApiOkResponse({ type: LiveHealthDto })
  live(): LiveHealthDto {
    return { status: 'ok', uptime: Math.round(process.uptime() * 10) / 10 };
  }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Readiness probe',
    description:
      'Checks PostgreSQL and Redis. Responds 503 `SERVICE_UNAVAILABLE` while a dependency is down.',
  })
  @ApiOkResponse({ type: ReadyHealthDto })
  @ApiResponse({
    status: HttpStatus.SERVICE_UNAVAILABLE,
    description: 'A dependency is unavailable',
  })
  async ready(): Promise<ReadyHealthDto> {
    try {
      const result = await this.health.check([
        () => this.dependencies.database(),
        () => this.dependencies.redisCheck(),
      ]);
      return { status: result.status, details: result.details as ReadyHealthDto['details'] };
    } catch (err) {
      if (err instanceof ServiceUnavailableException) {
        const body = err.getResponse() as {
          error?: Record<string, unknown>;
          details?: Record<string, unknown>;
        };
        throw new ApiException(
          HttpStatus.SERVICE_UNAVAILABLE,
          'SERVICE_UNAVAILABLE',
          'Service is not ready',
          body.details ?? body.error,
        );
      }
      throw err;
    }
  }
}
