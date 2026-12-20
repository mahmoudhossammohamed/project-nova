import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { Tone } from './badge';

const accents: Record<Tone, string> = {
  neutral: 'text-fg',
  success: 'text-ok',
  warning: 'text-warn',
  danger: 'text-bad',
  info: 'text-info',
  brand: 'text-brand',
};

/** One headline number. `value` is already formatted by the caller (it comes from the API). */
export function StatCard({
  label,
  value,
  hint,
  tone = 'neutral',
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: Tone;
  icon?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-line bg-surface p-5 shadow-card">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-muted">{label}</p>
        {icon ? (
          <span aria-hidden="true" className={cn('shrink-0', accents[tone])}>
            {icon}
          </span>
        ) : null}
      </div>
      <p className={cn('mt-2 text-3xl font-semibold tracking-tight tabular-nums', accents[tone])}>
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}
