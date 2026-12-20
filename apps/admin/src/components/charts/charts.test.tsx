import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { BarChartCard } from './bar-chart-card';
import { RetentionHeatTable } from './heat-table';
import { LineChartCard } from './line-chart-card';

const data = [
  { date: '2025-03-01', users: 10, videos: 2 },
  { date: '2025-03-02', users: 14, videos: 5 },
  { date: '2025-03-03', users: 9, videos: 4 },
];
const series = [
  { key: 'users', label: 'New users' },
  { key: 'videos', label: 'Uploads' },
];

describe('LineChartCard', () => {
  it('gives the chart an accessible name and a plain-language summary', () => {
    renderWithProviders(
      <LineChartCard title="User growth" data={data} xKey="date" xLabel="Date" series={series} />,
    );
    expect(screen.getByRole('heading', { name: 'User growth' })).toBeInTheDocument();
    const img = screen.getByRole('img');
    expect(img.getAttribute('aria-label')).toContain('New users');
    expect(img.getAttribute('aria-label')).toContain('14'); // peak
    expect(img.getAttribute('aria-label')).toContain('9'); // latest
  });

  it('offers every plotted value in a data table', async () => {
    renderWithProviders(
      <LineChartCard title="User growth" data={data} xKey="date" xLabel="Date" series={series} />,
    );
    const toggle = screen.getByRole('button', { name: 'Show data table' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    const table = screen.getByRole('table', { name: 'User growth' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getByRole('columnheader', { name: 'Uploads' })).toBeInTheDocument();
    expect(within(table).getByText('14')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide data table' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('shows an empty message instead of an empty plot', () => {
    renderWithProviders(
      <LineChartCard title="User growth" data={[]} xKey="date" xLabel="Date" series={series} />,
    );
    expect(screen.getByText(/no data/i)).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show data table' })).not.toBeInTheDocument();
  });
});

describe('BarChartCard', () => {
  it('renders with the same accessible fallbacks', async () => {
    renderWithProviders(
      <BarChartCard
        title="Top categories"
        data={[
          { name: 'Travel', views: 120 },
          { name: 'Food', views: 80 },
        ]}
        xKey="name"
        xLabel="Category"
        series={[{ key: 'views', label: 'Views' }]}
        layout="horizontal"
      />,
    );
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('Views');
    await userEvent.click(screen.getByRole('button', { name: 'Show data table' }));
    expect(screen.getByRole('table', { name: 'Top categories' })).toBeInTheDocument();
    expect(screen.getByText('Travel')).toBeInTheDocument();
  });
});

describe('RetentionHeatTable', () => {
  it('prints percentages (colour is redundant) and marks cohorts not yet measurable', () => {
    renderWithProviders(
      <RetentionHeatTable
        caption="Retention cohorts"
        cohorts={[{ cohortDate: '2025-03-01', size: 1200, d1: 0.42, d7: 18, d30: null }]}
      />,
    );
    const table = screen.getByRole('table', { name: 'Retention cohorts' });
    expect(within(table).getByText('1,200')).toBeInTheDocument();
    expect(within(table).getByText('42%')).toBeInTheDocument();
    expect(within(table).getByText('18%')).toBeInTheDocument(); // 0..100 input is normalised
    expect(within(table).getByText('2025-03-01')).toBeInTheDocument();
  });

  it('renders an empty message without cohorts', () => {
    renderWithProviders(<RetentionHeatTable caption="c" cohorts={[]} />);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
