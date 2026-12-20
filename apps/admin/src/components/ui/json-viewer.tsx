'use client';

import { useT } from '@/i18n/client';
import { cn } from '@/lib/cn';

const SENSITIVE_KEY = /token|secret|password|passwd|authorization|cookie|api[-_]?key|signature/i;
const MAX_DEPTH = 6;
const MAX_ITEMS = 100;
const MAX_STRING = 600;

function Primitive({ value }: { value: unknown }) {
  if (value === null) return <span className="text-muted">null</span>;
  if (typeof value === 'string') {
    const text = value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
    return <span className="break-all text-ok">&quot;{text}&quot;</span>;
  }
  if (typeof value === 'number' || typeof value === 'bigint')
    return <span className="text-info">{String(value)}</span>;
  if (typeof value === 'boolean') return <span className="text-warn">{String(value)}</span>;
  return <span className="text-muted">{String(value)}</span>;
}

function Node({ name, value, depth }: { name?: string; value: unknown; depth: number }) {
  const t = useT();
  const label = name !== undefined ? <span className="text-fg">{name}: </span> : null;

  if (name !== undefined && SENSITIVE_KEY.test(name)) {
    return (
      <div className="py-0.5">
        {label}
        <span className="text-muted italic">{t('common.redacted')}</span>
      </div>
    );
  }

  if (typeof value !== 'object' || value === null) {
    return (
      <div className="py-0.5">
        {label}
        <Primitive value={value} />
      </div>
    );
  }

  const entries: Array<[string, unknown]> = Array.isArray(value)
    ? value.map((v, i) => [String(i), v])
    : Object.entries(value as Record<string, unknown>);
  const open = Array.isArray(value) ? ['[', ']'] : ['{', '}'];

  if (entries.length === 0) {
    return (
      <div className="py-0.5">
        {label}
        <span className="text-muted">
          {open[0]}
          {open[1]}
        </span>
      </div>
    );
  }
  if (depth >= MAX_DEPTH) {
    return (
      <div className="py-0.5">
        {label}
        <span className="text-muted">
          {open[0]}…{open[1]}
        </span>
      </div>
    );
  }

  return (
    <details open={depth < 2} className="py-0.5">
      <summary className="cursor-pointer select-none">
        {label}
        <span className="text-muted">
          {open[0]} {entries.length} {open[1]}
        </span>
      </summary>
      <div className="ms-4 border-s border-line ps-3">
        {entries.slice(0, MAX_ITEMS).map(([key, child]) => (
          <Node key={key} name={key} value={child} depth={depth + 1} />
        ))}
        {entries.length > MAX_ITEMS ? (
          <p className="text-muted">… +{entries.length - MAX_ITEMS}</p>
        ) : null}
      </div>
    </details>
  );
}

/** Read-only JSON tree. Text is rendered through React (never as HTML); secret-looking keys are masked. */
export function JsonViewer({
  data,
  className,
  label,
}: {
  data: unknown;
  className?: string;
  label?: string;
}) {
  const t = useT();
  const empty =
    data === null ||
    data === undefined ||
    (typeof data === 'object' && Object.keys(data as object).length === 0);
  return (
    <div
      role="group"
      aria-label={label ?? t('common.jsonViewer')}
      className={cn(
        'overflow-x-auto rounded-lg border border-line bg-subtle p-3 font-mono text-xs leading-relaxed',
        className,
      )}
    >
      {empty ? (
        <span className="text-muted">{t('common.emptyObject')}</span>
      ) : (
        <Node value={data} depth={0} />
      )}
    </div>
  );
}
