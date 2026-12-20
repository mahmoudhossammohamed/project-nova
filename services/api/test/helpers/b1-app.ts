import { jest } from '@jest/globals';
import path from 'node:path';
import { LocalStorageProvider } from '@nova/storage';
import { QueuesService } from '../../src/common/queues/queues.service';
import { STORAGE_PROVIDER } from '../../src/common/media';
import { createTestApp, type TestApp } from './test-app';

export interface QueuedJob {
  queue: string;
  name: string;
  data: Record<string, unknown>;
  options?: Record<string, unknown>;
}

export interface B1App extends TestApp {
  /** Jobs the API tried to enqueue (the worker is simulated by calling the internal callbacks). */
  jobs: QueuedJob[];
  /** Real on-disk storage adapter (same one the `/storage/local` and `/media` routes use). */
  disk: LocalStorageProvider;
  /** Fails the next `queues.add` calls when set. */
  queueFails: { value: boolean };
}

export const STORAGE_ROOT = path.resolve(process.cwd(), '.data/e2e-storage-b1');
export const INTERNAL_TOKEN = 'e2e-internal-token-0123456789-abcdefghijk';

/** Full app with the real local storage adapter and a recording fake queue. */
export async function createB1App(): Promise<B1App> {
  const jobs: QueuedJob[] = [];
  const queueFails = { value: false };
  const disk = new LocalStorageProvider({
    provider: 'local',
    rootDir: STORAGE_ROOT,
    signingSecret: process.env.MEDIA_SIGNING_SECRET as string,
    apiPublicUrl: 'http://api.test',
  });
  const ctx = await createTestApp({
    customize: (builder) => builder.overrideProvider(STORAGE_PROVIDER).useValue(disk),
  });
  // Record instead of enqueueing: the worker is simulated through the internal callbacks.
  jest.spyOn(ctx.app.get(QueuesService), 'add').mockImplementation(((
    queue: string,
    name: string,
    data: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => {
    if (queueFails.value) return Promise.reject(new Error('redis down'));
    jobs.push({ queue, name, data, options });
    return Promise.resolve({ id: options?.jobId });
  }) as never);
  return Object.assign(ctx, { jobs, disk, queueFails }) as B1App;
}

/** Path + query of an absolute URL returned by the API (supertest talks to the in-process server). */
export const localPath = (url: string): string => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};
