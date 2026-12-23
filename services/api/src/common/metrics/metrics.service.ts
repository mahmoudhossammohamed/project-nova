import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { QueuesService, ALL_QUEUE_NAMES } from '../queues';
import { RealtimeService } from '../realtime';
import { TelemetryService } from '../telemetry';

const QUEUE_STATES = ['waiting', 'active', 'delayed', 'failed'] as const;

/**
 * Owns the Prometheus registry (own registry, never the global one, so tests can boot many apps):
 * process/Node defaults, `nova_http_request_duration_seconds`, `nova_queue_jobs` (BullMQ counts per queue
 * and state, read on scrape) and `nova_ws_connections` (sockets of this instance in `/realtime`).
 */
@Injectable()
export class MetricsService implements OnModuleDestroy {
  readonly registry = new Registry();
  private readonly httpDuration: Histogram<'method' | 'route' | 'status'>;
  private readonly httpRequests: Counter<'method' | 'route' | 'status'>;
  private readonly securityEvents: Counter<'event'>;

  constructor(
    private readonly queues: QueuesService,
    private readonly realtime: RealtimeService,
    private readonly telemetry: TelemetryService,
  ) {
    collectDefaultMetrics({ register: this.registry, prefix: 'nova_' });

    this.httpDuration = new Histogram({
      name: 'nova_http_request_duration_seconds',
      help: 'HTTP request duration by method, route template and status code',
      labelNames: ['method', 'route', 'status'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.registry],
    });
    this.httpRequests = new Counter({
      name: 'nova_http_requests_total',
      help: 'HTTP requests by method, route template and status code',
      labelNames: ['method', 'route', 'status'],
      registers: [this.registry],
    });
    this.securityEvents = new Counter({
      name: 'nova_security_events_total',
      help: 'Security-relevant events (failed logins, lock-outs, refresh-token reuse, MFA failures, rejected uploads, ...)',
      labelNames: ['event'],
      registers: [this.registry],
    });

    const queueService = this.queues;
    new Gauge({
      name: 'nova_queue_jobs',
      help: 'BullMQ jobs per queue and state',
      labelNames: ['queue', 'state'],
      registers: [this.registry],
      async collect() {
        this.reset();
        await Promise.all(
          ALL_QUEUE_NAMES.map(async (queue) => {
            try {
              const counts = await queueService.queue(queue).getJobCounts(...QUEUE_STATES);
              for (const state of QUEUE_STATES) {
                this.set({ queue, state }, counts[state] ?? 0);
              }
            } catch {
              // Redis unreachable: leave the queue out; `nova_up`-style alerts cover it via readiness.
            }
          }),
        );
      },
    });

    const sockets = this.realtime;
    new Gauge({
      name: 'nova_ws_connections',
      help: 'Open Socket.IO connections of this instance in the /realtime namespace',
      registers: [this.registry],
      collect() {
        this.set(sockets.connectionCount);
      },
    });
  }

  observeHttp(method: string, route: string, status: number, seconds: number): void {
    const labels = { method, route, status: String(status) };
    this.httpDuration.observe(labels, seconds);
    this.httpRequests.inc(labels);
  }

  observeSecurityEvent(event: string): void {
    this.securityEvents.inc({ event });
  }

  render(): Promise<string> {
    return Registry.merge([this.registry, this.telemetry.registry]).metrics();
  }

  onModuleDestroy(): void {
    this.registry.clear();
  }
}
