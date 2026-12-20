/** Deterministic formatting helpers (UTC) so server and client renders never disagree. */

type Dateish = string | number | Date | null | undefined;

function toDate(value: Dateish): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDateTime(value: Dateish, locale = 'en', fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(d);
}

export function formatDate(value: Dateish, locale = 'en', fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(d);
}

/** Short axis label for charts (`Mar 4`). */
export function formatShortDate(value: Dateish, locale = 'en'): string {
  const d = toDate(value);
  if (!d) return '';
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

export function formatNumber(
  value: number | null | undefined,
  locale = 'en',
  fallback = '—',
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return fallback;
  return new Intl.NumberFormat(locale).format(value);
}

export function formatCompact(
  value: number | null | undefined,
  locale = 'en',
  fallback = '—',
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return fallback;
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(
    value,
  );
}

/** `ratio` is 0..1 (e.g. 0.42 → "42%"). */
export function formatPercent(
  ratio: number | null | undefined,
  locale = 'en',
  fallback = '—',
): string {
  if (ratio === null || ratio === undefined || Number.isNaN(ratio)) return fallback;
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
    ratio,
  );
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

export function formatBytes(
  bytes: number | null | undefined,
  locale = 'en',
  fallback = '—',
): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return fallback;
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${BYTE_UNITS[unit]}`;
}

/** `65_000` ms → `1:05`; `3_725_000` → `1:02:05`. */
export function formatDurationMs(ms: number | null | undefined, fallback = '—'): string {
  if (ms === null || ms === undefined || Number.isNaN(ms) || ms < 0) return fallback;
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Human readable span: `95` s → `1m 35s`, `5400` s → `1h 30m`. */
export function formatSeconds(seconds: number | null | undefined, fallback = '—'): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds) || seconds < 0)
    return fallback;
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function formatHours(hours: number | null | undefined, fallback = '—'): string {
  if (hours === null || hours === undefined || Number.isNaN(hours)) return fallback;
  return hours < 1 ? formatSeconds(hours * 3600) : `${Math.round(hours * 10) / 10}h`;
}

export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…` : text;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = (parts.length > 1 ? [parts[0], parts[parts.length - 1]] : [parts[0] ?? '?']).map(
    (p) => Array.from(p ?? '')[0] ?? '',
  );
  return letters.join('').toUpperCase().slice(0, 2) || '?';
}
