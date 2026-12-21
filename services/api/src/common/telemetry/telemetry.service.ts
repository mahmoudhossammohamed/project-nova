import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Counter, Histogram, Registry } from 'prom-client';

/**
 * Application-level Prometheus metrics that low-level building blocks (cache, feed, event ingestion,
 * circuit breakers) can emit without depending on `MetricsModule` (which itself depends on queues and
 * realtime). It owns a separate registry that `MetricsService` merges into `/metrics`.
 *
 * Metrics are created lazily and memoised by name, so callers just do
 * `telemetry.counter('nova_cache_requests_total', 'help', ['namespace', 'result']).inc({...})`.
 */
@Injectable()
export class TelemetryService implements OnModuleDestroy {
  readonly registry = new Registry();
  private readonly counters = new Map<string, Counter<string>>();
  private readonly histograms = new Map<string, Histogram<string>>();

  counter<L extends string>(name: string, help: string, labelNames: readonly L[]): Counter<L> {
    let metric = this.counters.get(name);
    if (!metric) {
      metric = new Counter({ name, help, labelNames, registers: [this.registry] });
      this.counters.set(name, metric);
    }
    return metric as Counter<L>;
  }

  histogram<L extends string>(
    name: string,
    help: string,
    labelNames: readonly L[],
    buckets: number[],
  ): Histogram<L> {
    let metric = this.histograms.get(name);
    if (!metric) {
      metric = new Histogram({ name, help, labelNames, buckets, registers: [this.registry] });
      this.histograms.set(name, metric);
    }
    return metric as Histogram<L>;
  }

  onModuleDestroy(): void {
    this.registry.clear();
  }
}
