import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  NOTIFICATIONS_PORT,
  type NotificationsPort,
  type NotifyInput,
} from '../notifications-port';
import { REPORTS_PORT, type ReportsPort, type ReportSubmission } from './reports.port';
import { VIDEO_VIEWS_PORT, type VideoViewModel, type VideoViewsPort } from './video-views.port';

/**
 * Late-bound access to the ports other modules implement (`NOTIFICATIONS_PORT`, `REPORTS_PORT`,
 * `VIDEO_VIEWS_PORT`). Providers are looked up across the whole application on first use, so the
 * implementing module does not have to be global or imported here, and an absent implementation degrades
 * to a no-op (notifications, reports) instead of failing at boot.
 */
@Injectable()
export class FeaturePortsService {
  private readonly logger = new Logger(FeaturePortsService.name);
  private readonly cache = new Map<symbol, unknown>();

  constructor(private readonly moduleRef: ModuleRef) {}

  private resolve<T>(token: symbol): T | null {
    if (this.cache.has(token)) return this.cache.get(token) as T;
    try {
      const port = this.moduleRef.get<T>(token, { strict: false });
      this.cache.set(token, port);
      return port;
    } catch {
      return null;
    }
  }

  /** Fire-and-forget safe: never throws; without a bound `NotificationsPort` it does nothing. */
  async notify(input: NotifyInput): Promise<void> {
    const port = this.resolve<NotificationsPort>(NOTIFICATIONS_PORT);
    if (!port) return;
    try {
      await port.notify(input);
    } catch (err) {
      this.logger.warn(`notification ${input.type} failed: ${(err as Error).message}`);
    }
  }

  async notifyAll(inputs: NotifyInput[]): Promise<void> {
    await Promise.all(inputs.map((input) => this.notify(input)));
  }

  /** Errors of the implementation (e.g. `409 ALREADY_REPORTED`) propagate to the caller. */
  async submitReport(report: ReportSubmission): Promise<{ id: string }> {
    const port = this.resolve<ReportsPort>(REPORTS_PORT);
    if (port) return port.submit(report);
    this.logger.warn(`no ReportsPort bound; report on ${report.targetType} dropped`);
    return { id: randomUUID() };
  }

  hasVideoViews(): boolean {
    return this.resolve<VideoViewsPort>(VIDEO_VIEWS_PORT) !== null;
  }

  async videoViews(ids: string[], viewerId: string | null): Promise<VideoViewModel[]> {
    if (ids.length === 0) return [];
    const port = this.resolve<VideoViewsPort>(VIDEO_VIEWS_PORT);
    if (!port) throw new Error('VIDEO_VIEWS_PORT is not bound (videos module missing)');
    return port.viewsByIds(ids, viewerId);
  }
}
