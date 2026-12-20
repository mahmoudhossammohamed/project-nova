import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { navigation } from '@/test/navigation-mock';
import { renderWithProviders } from '@/test/render';
import { RuleFormDialog } from './rule-form-dialog';

const save = vi.hoisted(() => vi.fn());
vi.mock('@/actions/moderation', () => ({ saveRuleAction: save }));
vi.mock('next/navigation', async () => (await import('@/test/navigation-mock')).navigationModule);

beforeEach(() => {
  navigation.reset();
  save.mockReset().mockResolvedValue({ ok: true, data: undefined });
});

async function fill(name: string, pattern: string, type?: string) {
  await userEvent.type(screen.getByLabelText(/^Name/), name);
  if (type) await userEvent.selectOptions(screen.getByLabelText('Type'), type);
  fireEvent.change(screen.getByLabelText(/^Pattern/), { target: { value: pattern } });
}

describe('RuleFormDialog', () => {
  it('submits a keyword rule with sensible defaults', async () => {
    const onOpenChange = vi.fn();
    renderWithProviders(<RuleFormDialog open onOpenChange={onOpenChange} />);
    await fill('No spam', 'free money');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(save.mock.calls[0]![0].values).toMatchObject({
      name: 'No spam',
      type: 'KEYWORD',
      pattern: 'free money',
      action: 'FLAG',
      isActive: true,
    });
  });

  it('flags an invalid regular expression live and blocks saving', async () => {
    renderWithProviders(<RuleFormDialog open onOpenChange={vi.fn()} />);
    await fill('Bad regex', '(unclosed', 'REGEX');
    expect(screen.getByText('This is not a valid regular expression.')).toBeInTheDocument();
    expect(screen.queryByText('Valid regular expression.')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Pattern/)).toBeInvalid();
  });

  it('confirms a valid regex and rejects catastrophic-backtracking shapes', async () => {
    renderWithProviders(<RuleFormDialog open onOpenChange={vi.fn()} />);
    await fill('Phone', '\\d{3}-\\d{4}', 'REGEX');
    expect(screen.getByText('Valid regular expression.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Pattern/), { target: { value: '(a+)+$' } });
    expect(screen.getByText(/catastrophic backtracking/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).not.toHaveBeenCalled();
  });

  it('requires a domain for link rules and at least one target', async () => {
    renderWithProviders(<RuleFormDialog open onOpenChange={vi.fn()} />);
    await fill('Bad links', 'not a domain', 'LINK_DOMAIN');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Pattern/)).toBeInvalid();

    fireEvent.change(screen.getByLabelText(/^Pattern/), { target: { value: 'bad.example' } });
    for (const box of screen.getAllByRole('checkbox', { checked: true }))
      await userEvent.click(box);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('tests the pattern against sample text', async () => {
    renderWithProviders(<RuleFormDialog open onOpenChange={vi.fn()} />);
    await fill('Spam', 'spam');
    await userEvent.click(screen.getByText('Test against sample text', { selector: 'summary' }));
    await userEvent.type(screen.getByPlaceholderText(/Paste sample text/), 'this is SPAM');
    expect(screen.getByText('Match')).toBeInTheDocument();
    await userEvent.clear(screen.getByPlaceholderText(/Paste sample text/));
    await userEvent.type(screen.getByPlaceholderText(/Paste sample text/), 'harmless');
    expect(screen.getByText('No match')).toBeInTheDocument();
  });

  it('rejects out-of-range severity', async () => {
    renderWithProviders(<RuleFormDialog open onOpenChange={vi.fn()} />);
    await fill('Spam', 'spam');
    fireEvent.change(screen.getByLabelText(/^Severity/), { target: { value: '42' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Severity/)).toBeInvalid();
  });
});
