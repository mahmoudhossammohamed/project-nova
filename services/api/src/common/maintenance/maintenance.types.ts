import { DiscoveryService } from '@nestjs/core';
import { JOBS } from '@nova/shared-contracts';

export type MaintenanceJobName = (typeof JOBS)[keyof typeof JOBS];

export interface MaintenanceContext {
  /** The job name this run was triggered for (`JOBS.EXPIRE_STORIES`, …). */
  job: MaintenanceJobName | string;
  /** When the run started. */
  startedAt: Date;
}

/**
 * A unit of periodic work. Implement it on an injectable provider and decorate the class with
 * `@MaintenanceTask({ job: JOBS.X })`; the `MaintenanceModule` discovers the provider and calls `run`
 * whenever the repeatable job fires. Several handlers may share a job; a failing handler does not stop
 * the others (the job is then reported as failed and retried by BullMQ). Handlers must be idempotent.
 *
 * ```ts
 * @Injectable()
 * @MaintenanceTask({ job: JOBS.EXPIRE_STORIES })
 * export class ExpireStoriesTask implements MaintenanceTaskHandler {
 *   async run(): Promise<void> { … }
 * }
 * ```
 * Register the class in the `providers` of your module – nothing else is required.
 */
export interface MaintenanceTaskHandler {
  run(context: MaintenanceContext): Promise<unknown> | unknown;
}

export const MaintenanceTask = DiscoveryService.createDecorator<{ job: MaintenanceJobName }>();
