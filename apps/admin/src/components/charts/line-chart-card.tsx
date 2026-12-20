'use client';

import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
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

export interface LineChartCardProps {
  title: string;
  description?: string;
  data: ChartRow[];
  /** Key holding the x value (ISO date strings are formatted as short dates). */
  xKey: string;
  xLabel: string;
  series: ChartSeries[];
  height?: number;
  actions?: React.ReactNode;
}

export function LineChartCard({
  title,
  description,
  data,
  xKey,
  xLabel,
  series,
  height = 280,
  actions,
}: LineChartCardProps) {
  const fmt = useChartFormat();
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
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey={xKey}
            tickFormatter={fmt.x}
            tick={{ fill: 'var(--muted)', fontSize: 12 }}
            stroke="var(--line)"
            minTickGap={24}
          />
          <YAxis
            tickFormatter={fmt.axis}
            tick={{ fill: 'var(--muted)', fontSize: 12 }}
            stroke="var(--line)"
            width={48}
            allowDecimals={false}
          />
          <Tooltip
            formatter={(value) => fmt.value(value as number)}
            labelFormatter={(label) => fmt.x(label as string)}
            contentStyle={{
              background: 'var(--surface)',
              border: '1px solid var(--line)',
              borderRadius: 8,
              color: 'var(--fg)',
            }}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {series.map((s, i) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={seriesColor(s, i)}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}
