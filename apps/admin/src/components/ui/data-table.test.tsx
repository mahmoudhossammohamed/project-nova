import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { navigation } from '@/test/navigation-mock';
import { renderWithProviders } from '@/test/render';
import { DataTable, type Column } from './data-table';
import { StatCard } from './stat-card';
import { EmptyState } from './empty-state';
import { ErrorState } from './error-state';

vi.mock('next/navigation', async () => (await import('@/test/navigation-mock')).navigationModule);

interface Row {
  id: string;
  name: string;
  count: number;
}
const rows: Row[] = [
  { id: 'a', name: 'Alpha', count: 3 },
  { id: 'b', name: 'Beta', count: 5 },
];
const columns: Column<Row>[] = [
  { key: 'name', header: 'Name', cell: (r) => r.name, sortKey: 'name' },
  { key: 'count', header: 'Count', cell: (r) => r.count, align: 'end' },
];

beforeEach(() => navigation.reset('/users', 'status=ACTIVE&page=2'));

describe('DataTable', () => {
  const base = { columns, rows, rowKey: (r: Row) => r.id, caption: 'Users' };

  it('renders an accessible table with a caption and data', () => {
    renderWithProviders(<DataTable {...base} />);
    const table = screen.getByRole('table', { name: 'Users' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByRole('cell', { name: 'Alpha' })).toBeInTheDocument();
  });

  it('marks the active sort column and links to the next sort state, keeping the filters', () => {
    renderWithProviders(<DataTable {...base} sort={{ sort: 'name', order: 'asc' }} />);
    const header = screen.getByRole('columnheader', { name: /name/i });
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    const link = within(header).getByRole('link');
    const href = link.getAttribute('href') ?? '';
    expect(href).toContain('/users?');
    expect(href).toContain('sort=name');
    expect(href).toContain('order=desc');
    expect(href).toContain('status=ACTIVE');
    expect(href).not.toContain('page=');
  });

  it('exposes unsorted sortable columns as aria-sort=none', () => {
    renderWithProviders(<DataTable {...base} sort={{ sort: undefined, order: 'desc' }} />);
    expect(screen.getByRole('columnheader', { name: /name/i })).toHaveAttribute(
      'aria-sort',
      'none',
    );
  });

  it('links the first column when rows are navigable and renders row actions', () => {
    renderWithProviders(
      <DataTable
        {...base}
        rowHref={(r) => `/users/${r.id}`}
        rowActions={(r) => <button>Act {r.name}</button>}
        actionsLabel="Row actions"
      />,
    );
    expect(screen.getByRole('link', { name: 'Alpha' })).toHaveAttribute('href', '/users/a');
    expect(screen.getByRole('button', { name: 'Act Beta' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Row actions' })).toBeInTheDocument();
  });

  it('renders pagination controls that keep the URL state', () => {
    renderWithProviders(
      <DataTable {...base} pagination={{ page: 2, pageSize: 20, total: 45, totalPages: 3 }} />,
    );
    expect(screen.getByRole('navigation', { name: /pagination/i })).toBeInTheDocument();
    expect(screen.getByText(/21.*40.*45/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Next' })).toHaveAttribute(
      'href',
      '/users?status=ACTIVE&page=3',
    );
    expect(screen.getByRole('link', { name: 'Previous' })).toHaveAttribute(
      'href',
      '/users?status=ACTIVE',
    );
  });

  it('disables previous on the first page and next on the last', () => {
    navigation.reset('/users', '');
    renderWithProviders(
      <DataTable {...base} pagination={{ page: 1, pageSize: 20, total: 5, totalPages: 1 }} />,
    );
    expect(screen.queryByRole('link', { name: 'Previous' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Next' })).not.toBeInTheDocument();
  });

  it('shows the empty state instead of an empty table', () => {
    renderWithProviders(<DataTable {...base} rows={[]} empty={<EmptyState title="No users" />} />);
    expect(screen.getByText('No users')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows a loading skeleton and the error slot', () => {
    const { rerender } = render(<DataTable {...base} loading />);
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    rerender(<DataTable {...base} error={<p role="alert">Boom</p>} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Boom');
  });
});

describe('StatCard', () => {
  it('renders label, value and hint', () => {
    render(<StatCard label="Total users" value="1,204" hint="+12 today" tone="success" />);
    expect(screen.getByText('Total users')).toBeInTheDocument();
    expect(screen.getByText('1,204')).toBeInTheDocument();
    expect(screen.getByText('+12 today')).toBeInTheDocument();
  });

  it('hides decorative icons from assistive technology', () => {
    render(<StatCard label="Reports" value={4} icon={<svg data-testid="icon" />} />);
    expect(screen.getByTestId('icon').parentElement).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('ErrorState', () => {
  it('announces the error and exposes a retry action with the request id', () => {
    renderWithProviders(
      <ErrorState
        title="Could not load users"
        error={{ status: 503, code: 'API_UNAVAILABLE', message: 'down', requestId: 'req-1' }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load users');
    expect(screen.getByText(/req-1/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('does not offer a retry for permission errors', () => {
    renderWithProviders(<ErrorState error={{ status: 403, code: 'FORBIDDEN', message: 'no' }} />);
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });
});
