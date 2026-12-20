'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ChartCard,
  seriesColor,
  useChartFormat,
  type ChartRow,
  type ChartSeries,
} from './chart-card';

export interface BarChartCardProps {
  title: string;
  description?: string;
  data: ChartRow[];
  xKey: string;
  xLabel: string;
  series: ChartSeries[];
  /** `horizontal` draws bars left-to-right with categories on the y axis (long labels). */
  layout?: 'vertical' | 'horizontal';
  stacked?: boolean;
  height?: number;
  actions?: React.ReactNode;
}

export function BarChartCard({
  title,
  description,
  data,
  xKey,
  xLabel,
  series,
  layout = 'vertical',
  stacked,
  height = 280,
  actions,
}: BarChartCardProps) {
  const fmt = useChartFormat();
  const horizontal = layout === 'horizontal';
  return (
    <ChartCard
      title={title}
      description={description}
      data={data}
      xKey={xKey}
      xLabel={xLabel}
      series={series}
      height={height}
      actions={actions}
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <BarChart
          data={data}
          layout={horizontal ? 'vertical' : 'horizontal'}
          margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
        >
          <CartesianGrid
            stroke="var(--grid)"
            strokeDasharray="3 3"
            vertical={horizontal}
            horizontal={!horizontal}
          />
          {horizontal ? (
            <>
              <XAxis
                type="number"
                tickFormatter={fmt.axis}
                tick={{ fill: 'var(--muted)', fontSize: 12 }}
                stroke="var(--line)"
                allowDecimals={false}
              />
              <YAxis
                type="category"
                dataKey={xKey}
                tickFormatter={fmt.x}
                tick={{ fill: 'var(--muted)', fontSize: 12 }}
                stroke="var(--line)"
                width={120}
              />
            </>
          ) : (
            <>
              <XAxis
                dataKey={xKey}
                tickFormatter={fmt.x}
                tick={{ fill: 'var(--muted)', fontSize: 12 }}
                stroke="var(--line)"
                minTickGap={16}
              />
              <YAxis
                tickFormatter={fmt.axis}
                tick={{ fill: 'var(--muted)', fontSize: 12 }}
                stroke="var(--line)"
                width={48}
                allowDecimals={false}
              />
            </>
          )}
          <Tooltip
            cursor={{ fill: 'var(--subtle)' }}
            formatter={(value) => fmt.value(value as number)}
            contentStyle={{
              background: 'var(--surface)',
              border: '1px solid var(--line)',
              borderRadius: 8,
              color: 'var(--fg)',
            }}
          />
          {series.length > 1 ? <Legend wrapperStyle={{ fontSize: 12 }} /> : null}
          {series.map((s, i) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              fill={seriesColor(s, i)}
              stackId={stacked ? 'a' : undefined}
              radius={stacked ? 0 : [3, 3, 0, 0]}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}
