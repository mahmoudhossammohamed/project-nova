import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/lib/actions/types';
import { renderWithProviders } from '@/test/render';
import { ConfirmDialog } from './confirm-dialog';

vi.mock('next/navigation', async () => (await import('@/test/navigation-mock')).navigationModule);

const ok: ActionResult<unknown> = { ok: true, data: undefined };

function Harness({
  onConfirm,
  required = true,
  beforeConfirm,
}: {
  onConfirm: (input: { reason: string }) => Promise<ActionResult<unknown>>;
  required?: boolean;
  beforeConfirm?: () => boolean;
}) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button onClick={() => setOpen(true)}>reopen</button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Ban user"
        description="This hides the account."
        confirmLabel="Ban"
        tone="danger"
        reason={{ required }}
        beforeConfirm={beforeConfirm}
        onConfirm={onConfirm}
      />
    </>
  );
}

describe('ConfirmDialog', () => {
  it('renders an accessible modal with title and description', () => {
    renderWithProviders(<Harness onConfirm={vi.fn(async () => ok)} />);
    const dialog = screen.getByRole('dialog', { name: 'Ban user' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('This hides the account.');
  });

  it('refuses to submit without a reason', async () => {
    const onConfirm = vi.fn(async () => ok);
    renderWithProviders(<Harness onConfirm={onConfirm} />);
    await userEvent.click(screen.getByRole('button', { name: 'Ban' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toBeInvalid();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('refuses a whitespace-only reason', async () => {
    const onConfirm = vi.fn(async () => ok);
    renderWithProviders(<Harness onConfirm={onConfirm} />);
    await userEvent.type(screen.getByRole('textbox'), '     ');
    await userEvent.click(screen.getByRole('button', { name: 'Ban' }));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('submits the trimmed reason and closes on success', async () => {
    const onConfirm = vi.fn(async () => ok);
    renderWithProviders(<Harness onConfirm={onConfirm} />);
    await userEvent.type(screen.getByRole('textbox'), '  Repeated spam  ');
    await userEvent.click(screen.getByRole('button', { name: 'Ban' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onConfirm).toHaveBeenCalledWith({ reason: 'Repeated spam' });
  });

  it('stays open and shows the API error on failure', async () => {
    const onConfirm = vi.fn(async (): Promise<ActionResult<unknown>> => ({
      ok: false,
      error: { code: 'FORBIDDEN', message: 'You are not allowed to do that.' },
    }));
    renderWithProviders(<Harness onConfirm={onConfirm} />);
    await userEvent.type(screen.getByRole('textbox'), 'because');
    await userEvent.click(screen.getByRole('button', { name: 'Ban' }));
    expect(await screen.findByText('You are not allowed to do that.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('binds server field errors to the reason field', async () => {
    const onConfirm = vi.fn(async (): Promise<ActionResult<unknown>> => ({
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Invalid input',
        fieldErrors: { reason: 'Too vague' },
      },
    }));
    renderWithProviders(<Harness onConfirm={onConfirm} />);
    await userEvent.type(screen.getByRole('textbox'), 'because');
    await userEvent.click(screen.getByRole('button', { name: 'Ban' }));
    expect(await screen.findByText('Too vague')).toBeInTheDocument();
  });

  it('allows an empty reason when it is optional', async () => {
    const onConfirm = vi.fn(async () => ok);
    renderWithProviders(<Harness onConfirm={onConfirm} required={false} />);
    await userEvent.click(screen.getByRole('button', { name: 'Ban' }));
    expect(onConfirm).toHaveBeenCalledWith({ reason: '' });
  });

  it('lets extra validation block submission', async () => {
    const onConfirm = vi.fn(async () => ok);
    renderWithProviders(
      <Harness onConfirm={onConfirm} required={false} beforeConfirm={() => false} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Ban' }));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('closes with Escape and cancel, and starts clean when reopened', async () => {
    renderWithProviders(<Harness onConfirm={vi.fn(async () => ok)} />);
    await userEvent.type(screen.getByRole('textbox'), 'draft text');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.click(screen.getByText('reopen'));
    expect(screen.getByRole('textbox')).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('is not rendered without the provider tree either', () => {
    render(
      <ConfirmDialog
        open={false}
        onOpenChange={() => undefined}
        title="x"
        confirmLabel="y"
        onConfirm={async () => ok}
      />,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
