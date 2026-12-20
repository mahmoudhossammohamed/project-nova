import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('skeleton rounded-md', className)} />;
}

/** Announces loading to assistive tech once; the shapes themselves are hidden. */
function Busy({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

export function TableSkeleton({
  rows = 8,
  columns = 5,
  label = 'Loading…',
}: {
  rows?: number;
  columns?: number;
  label?: string;
}) {
  return (
    <Busy label={label} className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex gap-4 border-b border-line bg-subtle px-4 py-3">
        {Array.from({ length: columns }, (_, i) => (
          <Skeleton key={i} className="h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div
          key={r}
          className="flex items-center gap-4 border-b border-line px-4 py-4 last:border-b-0"
        >
          {Array.from({ length: columns }, (_, c) => (
            <Skeleton key={c} className={cn('h-4 flex-1', c === 0 && 'max-w-[40%]')} />
          ))}
        </div>
      ))}
    </Busy>
  );
}

export function CardGridSkeleton({
  count = 8,
  label = 'Loading…',
}: {
  count?: number;
  label?: string;
}) {
  return (
    <Busy label={label} className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="rounded-xl border border-line bg-surface p-5 shadow-card">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="mt-4 h-8 w-32" />
          <Skeleton className="mt-3 h-3 w-20" />
        </div>
      ))}
    </Busy>
  );
}

export function ChartSkeleton({
  height = 280,
  label = 'Loading…',
}: {
  height?: number;
  label?: string;
}) {
  return (
    <Busy label={label} className="rounded-xl border border-line bg-surface p-5 shadow-card">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="mt-2 h-3 w-64" />
      <Skeleton className="mt-6 w-full" />
      <div style={{ height }} />
    </Busy>
  );
}

export function PanelSkeleton({
  lines = 5,
  label = 'Loading…',
}: {
  lines?: number;
  label?: string;
}) {
  return (
    <Busy label={label} className="rounded-xl border border-line bg-surface p-5 shadow-card">
      <Skeleton className="h-4 w-40" />
      <div className="mt-5 space-y-3">
        {Array.from({ length: lines }, (_, i) => (
          <Skeleton key={i} className={cn('h-3.5', i % 3 === 2 ? 'w-2/3' : 'w-full')} />
        ))}
      </div>
    </Busy>
  );
}
