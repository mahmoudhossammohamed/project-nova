import { Injectable, Logger } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import {
  MaintenanceTask,
  type MaintenanceContext,
  type MaintenanceJobName,
  type MaintenanceTaskHandler,
} from './maintenance.types';

export interface MaintenanceRunResult {
  job: string;
  handlers: number;
  failures: Array<{ handler: string; error: string }>;
}

/** Finds the `@MaintenanceTask` providers and runs the handlers of a job. */
@Injectable()
export class MaintenanceService {
  private readonly logger = new Logger(MaintenanceService.name);
  private handlers: Map<string, Array<{ name: string; handler: MaintenanceTaskHandler }>> | null =
    null;

  constructor(private readonly discovery: DiscoveryService) {}

  /** Handlers registered for a job (discovered lazily, after every module has been initialised). */
  handlersFor(job: string): Array<{ name: string; handler: MaintenanceTaskHandler }> {
    if (!this.handlers) {
      const map = new Map<string, Array<{ name: string; handler: MaintenanceTaskHandler }>>();
      for (const wrapper of this.discovery.getProviders({ metadataKey: MaintenanceTask.KEY })) {
        const instance = wrapper.instance as MaintenanceTaskHandler | undefined;
        const options = this.discovery.getMetadataByDecorator(MaintenanceTask, wrapper);
        if (!instance || typeof instance.run !== 'function' || !options?.job) continue;
        const list = map.get(options.job) ?? [];
        list.push({ name: wrapper.name?.toString() ?? options.job, handler: instance });
        map.set(options.job, list);
      }
      this.handlers = map;
    }
    return this.handlers.get(job) ?? [];
  }

  /**
   * Runs every handler of `job` sequentially. A job without handlers is a no-op (modules are added
   * incrementally). Failures are collected; if any handler failed the result is also thrown as an Error
   * so BullMQ records the failure.
   */
  async run(job: MaintenanceJobName | string): Promise<MaintenanceRunResult> {
    const handlers = this.handlersFor(job);
    const result: MaintenanceRunResult = { job, handlers: handlers.length, failures: [] };
    if (handlers.length === 0) {
      this.logger.debug(`No handlers registered for maintenance job "${job}"`);
      return result;
    }
    const context: MaintenanceContext = { job, startedAt: new Date() };
    for (const { name, handler } of handlers) {
      try {
        await handler.run(context);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`Maintenance handler ${name} for "${job}" failed: ${message}`);
        result.failures.push({ handler: name, error: message });
      }
    }
    if (result.failures.length > 0) {
      throw new Error(
        `Maintenance job "${job}" failed in ${result.failures.length}/${handlers.length} handler(s): ${result.failures
          .map((f) => `${f.handler}: ${f.error}`)
          .join('; ')}`,
      );
    }
    return result;
  }
}
