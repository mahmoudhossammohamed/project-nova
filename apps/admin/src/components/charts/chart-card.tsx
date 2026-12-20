'use client';

import { useId, useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n/client';
import { formatCompact, formatNumber, formatShortDate } from '@/lib/format';
import { Card, CardBody, CardHeader } from '../ui/card';
import { Button } from '../ui/button';

export interface ChartSeries {
  key: string;
  label: string;
  /** CSS colour; defaults to the theme palette (`--chart-n`). */
  color?: string;
}

export const CHART_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
];

export const seriesColor = (series: ChartSeries, index: number) =>
  series.color ?? CHART_COLORS[index % CHART_COLORS.length]!;

export type ChartRow = Record<string, string | number | null>;

/** Locale-aware helpers shared by the chart wrappers. */
export function useChartFormat() {
  const { locale } = useI18n();
  return {
    locale,
    axis: (v: number) => formatCompact(v, locale),
    value: (v: number | string | null | undefined) =>
      typeof v === 'number' ? formatNumber(v, locale) : String(v ?? '—'),
    x: (v: string | number) =>
      typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)
        ? formatShortDate(v, locale)
        : String(v),
  };
}

/**
 * Shell shared by all charts: title, a plain-language summary (for screen readers and as a glance
 * caption) and an expandable data table that duplicates every plotted value.
 */
export function ChartCard({
  title,
  description,
  data,
  xKey,
  xLabel,
  series,
  children,
  actions,
  height = 280,
}: {
  title: string;
  description?: string;
  data: ChartRow[];
  xKey: string;
  xLabel: string;
  series: ChartSeries[];
  children: ReactNode;
  actions?: ReactNode;
  height?: number;
}) {
  const { t, locale } = useI18n();
  const fmt = useChartFormat();
  const [showTable, setShowTable] = useState(false);
  const headingId = useId();
  const tableId = useId();

  const summary = series
    .map((s) => {
      const values = data.map((row) => Number(row[s.key] ?? 0));
      if (values.length === 0) return '';
      return t('common.chartSummary', {
        label: s.label,
        count: formatNumber(values.length, locale),
        start: fmt.x(data[0]![xKey]!),
        end: fmt.x(data[data.length - 1]![xKey]!),
        latest: formatNumber(values[values.length - 1]!, locale),
        peak: formatNumber(Math.max(...values), locale),
      });
    })
    .filter(Boolean)
    .join(' ');

  return (
    <Card aria-labelledby={headingId}>
      <CardHeader
        id={headingId}
        title={title}
        description={description}
        actions={
          <>
            {actions}
            {data.length > 0 ? (
              <Button
                size="sm"
                variant="ghost"
                aria-expanded={showTable}
                aria-controls={tableId}
                onClick={() => setShowTable((v) => !v)}
              >
                {showTable ? t('common.chartHideTable') : t('common.chartDataTable')}
              </Button>
            ) : null}
          </>
        }
      />
      <CardBody>
        {data.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">{t('common.chartNoData')}</p>
        ) : (
          <figure aria-labelledby={headingId} className="m-0">
            <div style={{ height }} role="img" aria-label={summary || title}>
              {children}
            </div>
            <figcaption className="sr-only">{summary}</figcaption>
          </figure>
        )}
        <div
          id={tableId}
          hidden={!showTable}
          className="mt-4 max-h-72 overflow-auto rounded-lg border border-line"
        >
          {showTable ? (
            <table className="w-full text-sm">
              <caption className="sr-only">{title}</caption>
              <thead className="sticky top-0 bg-subtle text-xs text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-semibold">
                    {xLabel}
                  </th>
                  {series.map((s) => (
                    <th key={s.key} scope="col" className="px-3 py-2 text-end font-semibold">
                      {s.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line tabular-nums">
                {data.map((row, i) => (
                  <tr key={i}>
                    <th scope="row" className="px-3 py-1.5 text-start font-normal">
                      {fmt.x(row[xKey] ?? '')}
                    </th>
                    {series.map((s) => (
                      <td key={s.key} className="px-3 py-1.5 text-end">
                        {fmt.value(row[s.key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      </CardBody>
    </Card>
  );
}
