import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navigation } from '@/test/navigation-mock';
import { renderWithProviders } from '@/test/render';
import { FilterBar } from './filter-bar';
import { JsonViewer } from './json-viewer';
import { SearchInput } from './search-input';
import { Tabs } from './tabs';

vi.mock('next/navigation', async () => (await import('@/test/navigation-mock')).navigationModule);

beforeEach(() => navigation.reset('/users', 'page=3&status=ACTIVE'));
afterEach(() => vi.useRealTimers());

describe('SearchInput', () => {
  it('debounces and trims the reported value', () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    render(<SearchInput value="" onSearch={onSearch} delay={300} />);
    const box = screen.getByRole('searchbox');
    fireEvent.change(box, { target: { value: ' ja' } });
    fireEvent.change(box, { target: { value: ' jane ' } });
    act(() => void vi.advanceTimersByTime(299));
    expect(onSearch).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(2));
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledWith('jane');
  });

  it('searches immediately on Enter and does not repeat unchanged values', () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    render(<SearchInput value="" onSearch={onSearch} delay={300} />);
    const box = screen.getByRole('searchbox');
    fireEvent.change(box, { target: { value: 'abc' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSearch).toHaveBeenCalledWith('abc');
    act(() => void vi.advanceTimersByTime(1000));
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it('adopts external value changes (e.g. clear filters)', () => {
    const { rerender } = render(<SearchInput value="old" onSearch={vi.fn()} />);
    expect(screen.getByRole('searchbox')).toHaveValue('old');
    rerender(<SearchInput value="" onSearch={vi.fn()} />);
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });
});

describe('FilterBar', () => {
  const filters = [
    {
      type: 'select' as const,
      param: 'status',
      label: 'Status',
      options: [
        { value: 'ACTIVE', label: 'Active' },
        { value: 'BANNED', label: 'Banned' },
      ],
    },
    { type: 'text' as const, param: 'authorId', label: 'Author ID' },
  ];

  it('reflects URL state and updates the URL (resetting the page) when a filter changes', async () => {
    renderWithProviders(<FilterBar search={{ placeholder: 'Search users' }} filters={filters} />);
    expect(screen.getByLabelText('Status')).toHaveValue('ACTIVE');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'BANNED');
    expect(navigation.replace).toHaveBeenCalledWith('/users?status=BANNED', { scroll: false });
  });

  it('clears all managed filters but keeps unrelated params', async () => {
    navigation.reset('/users', 'page=3&status=ACTIVE&sort=username');
    renderWithProviders(<FilterBar search={{}} filters={filters} />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(navigation.replace).toHaveBeenCalledWith('/users?sort=username', { scroll: false });
  });

  it('hides the clear button when nothing is filtered', () => {
    navigation.reset('/users', '');
    renderWithProviders(<FilterBar filters={filters} />);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
  });

  it('commits free-text filters on blur', async () => {
    navigation.reset('/users', '');
    renderWithProviders(<FilterBar filters={filters} />);
    const input = screen.getByLabelText('Author ID');
    await userEvent.type(input, 'u_42');
    expect(navigation.replace).not.toHaveBeenCalled();
    await userEvent.tab();
    expect(navigation.replace).toHaveBeenCalledWith('/users?authorId=u_42', { scroll: false });
  });
});

describe('Tabs', () => {
  const items = [
    { id: 'a', label: 'Overview', content: <p>Panel A</p> },
    { id: 'b', label: 'Activity', content: <p>Panel B</p> },
    { id: 'c', label: 'Reports', content: <p>Panel C</p> },
  ];

  it('implements the tabs pattern with arrow key navigation', async () => {
    render(<Tabs items={items} label="User sections" />);
    expect(screen.getByRole('tablist', { name: 'User sections' })).toBeInTheDocument();
    const tabs = screen.getAllByRole('tab');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Panel A');
    tabs[0]!.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveFocus();
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Panel B');
    await userEvent.keyboard('{End}');
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowRight}');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  });
});

describe('JsonViewer', () => {
  it('renders values as text, never as HTML', () => {
    const { container } = renderWithProviders(
      <JsonViewer data={{ note: '<img src=x onerror=alert(1)>', n: 3, ok: true, nothing: null }} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(/<img src=x onerror=alert\(1\)>/)).toBeInTheDocument();
  });

  it('masks secret-looking keys at any depth', () => {
    renderWithProviders(
      <JsonViewer
        data={{
          user: 'ana',
          accessToken: 'tok-123',
          nested: { password: 'hunter2', Authorization: 'Bearer x', api_key: 'k' },
        }}
      />,
    );
    const view = screen.getByLabelText('JSON data');
    expect(view.textContent).not.toContain('tok-123');
    expect(view.textContent).not.toContain('hunter2');
    expect(view.textContent).not.toContain('Bearer x');
    expect(within(view).getAllByText('[redacted]')).toHaveLength(4);
    expect(within(view).getByText(/"ana"/)).toBeInTheDocument();
  });

  it('truncates very long strings and handles empty data', () => {
    const { rerender } = renderWithProviders(<JsonViewer data={{ blob: 'x'.repeat(5000) }} />);
    expect(screen.getByLabelText('JSON data').textContent!.length).toBeLessThan(1200);
    rerender(<JsonViewer data={null} />);
    expect(screen.getByLabelText('JSON data')).toBeInTheDocument();
  });
});
