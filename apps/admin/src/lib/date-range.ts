import type { SearchParams } from './table/params';

export const RANGE_DAYS = [7, 30, 90] as const;
export type RangeDays = (typeof RANGE_DAYS)[number];
export const DEFAULT_RANGE_DAYS: RangeDays = 30;

export interface DateRange {
  days: RangeDays;
  /** Inclusive UTC dates, `YYYY-MM-DD`. */
  from: string;
  to: string;
  interval: 'day' | 'week';
}

const DAY_MS = 86_400_000;
const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** `?range=7|30|90` → inclusive UTC date window ending today (invalid values fall back to 30 days). */
export function parseRange(sp: SearchParams, now: Date = new Date()): DateRange {
  const raw = Array.isArray(sp.range) ? sp.range[0] : sp.range;
  const days = (RANGE_DAYS as readonly number[]).includes(Number(raw))
    ? (Number(raw) as RangeDays)
    : DEFAULT_RANGE_DAYS;
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - (days - 1) * DAY_MS);
  return { days, from: isoDate(start), to: isoDate(end), interval: days > 30 ? 'week' : 'day' };
}
