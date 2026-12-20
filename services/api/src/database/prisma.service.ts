import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { AppConfigService } from '../config';
import { Prisma, PrismaClient } from '../generated/prisma/client';

/** Transaction client handed to `prisma.$transaction(async (tx) => …)` callbacks. */
export type PrismaTx = Prisma.TransactionClient;
/** Either the root client or a transaction client – accept this in helpers that may run in a tx. */
export type PrismaExecutor = PrismaClient | PrismaTx;

/** Splits the optional Prisma-style `?schema=` parameter off the URL (node-postgres ignores it). */
export function splitDatabaseUrl(url: string): { connectionString: string; schema?: string } {
  try {
    const parsed = new URL(url);
    const schema = parsed.searchParams.get('schema') ?? undefined;
    parsed.searchParams.delete('schema');
    return { connectionString: parsed.toString(), schema };
  } catch {
    return { connectionString: url };
  }
}

/**
 * The single Prisma client of the application (Prisma 7 driver adapter over `pg`).
 * Inject it anywhere – `DatabaseModule` is global.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: AppConfigService) {
    const { connectionString, schema } = splitDatabaseUrl(config.database.url);
    super({
      adapter: new PrismaPg({ connectionString, max: config.database.poolMax }, { schema }),
      // Tests subscribe to `query` events to guard against N+1 queries (see test/helpers/query-count.ts).
      log: config.isTest ? [{ emit: 'event', level: 'query' }] : ['warn', 'error'],
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Database connected');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /** Cheap liveness query used by the readiness probe. */
  async ping(): Promise<void> {
    await this.$queryRaw`SELECT 1`;
  }
}

/** `true` for a Prisma "known request" error with the given code (`P2002` unique, `P2025` not found, …). */
export function isPrismaError(
  error: unknown,
  code: string,
): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}
