import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface DescriptionItem {
  label: string;
  value: ReactNode;
}

/** Label/value pairs (`<dl>`); empty values render a muted dash. */
export function DescriptionList({
  items,
  className,
  columns = 2,
}: {
  items: DescriptionItem[];
  className?: string;
  columns?: 1 | 2;
}) {
  return (
    <dl
      className={cn('grid gap-x-6 gap-y-3 text-sm', columns === 2 && 'sm:grid-cols-2', className)}
    >
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-xs font-medium text-muted">{item.label}</dt>
          <dd className="mt-0.5 break-words">
            {item.value === null || item.value === undefined || item.value === '' ? (
              <span className="text-muted">—</span>
            ) : (
              item.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
