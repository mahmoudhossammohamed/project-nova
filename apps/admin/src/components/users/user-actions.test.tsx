import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { navigation } from '@/test/navigation-mock';
import { renderWithProviders } from '@/test/render';
import { UserActions, localInputToIso, type ManagedUser } from './user-actions';

const actions = vi.hoisted(() => ({
  suspendUserAction: vi.fn(),
  restrictUserAction: vi.fn(),
  banUserAction: vi.fn(),
  restoreUserAction: vi.fn(),
  verifyUserAction: vi.fn(),
  revokeVerificationAction: vi.fn(),
  changeUserRoleAction: vi.fn(),
}));
vi.mock('@/actions/users', () => actions);
vi.mock('next/navigation', async () => (await import('@/test/navigation-mock')).navigationModule);

const active: ManagedUser = {
  id: 'u7',
  name: 'Jane Doe',
  status: 'ACTIVE',
  role: 'USER',
  isVerified: false,
};

beforeEach(() => {
  navigation.reset();
  for (const fn of Object.values(actions))
    fn.mockReset().mockResolvedValue({ ok: true, data: undefined });
});

const buttons = () => screen.getAllByRole('button').map((b) => b.textContent);

describe('UserActions – role based visibility', () => {
  it('moderators can suspend and restrict but not ban, verify or change roles', () => {
    renderWithProviders(<UserActions user={active} />, { role: 'MODERATOR' });
    expect(buttons()).toEqual(['Suspend', 'Restrict']);
  });

  it('admins can also ban and verify, but not change roles', () => {
    renderWithProviders(<UserActions user={active} />, { role: 'ADMIN' });
    expect(buttons()).toEqual(['Suspend', 'Restrict', 'Ban', 'Verify']);
  });

  it('support agents get no account actions at all', () => {
    const { container } = renderWithProviders(<UserActions user={active} />, { role: 'SUPPORT' });
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('super admins additionally change roles', () => {
    renderWithProviders(<UserActions user={active} />, { role: 'SUPER_ADMIN' });
    expect(buttons()).toContain('Change role');
  });

  it('offers restore (not suspend) for restricted accounts and revoke for verified ones', () => {
    renderWithProviders(<UserActions user={{ ...active, status: 'BANNED', isVerified: true }} />, {
      role: 'ADMIN',
    });
    expect(buttons()).toContain('Restore');
    expect(buttons()).toContain('Revoke verification');
    expect(buttons()).not.toContain('Suspend');
    expect(buttons()).not.toContain('Verify');
  });

  it('offers restore (and no restrict) for restricted accounts', () => {
    renderWithProviders(<UserActions user={{ ...active, status: 'RESTRICTED' }} />, {
      role: 'MODERATOR',
    });
    expect(buttons()).toContain('Restore');
    expect(buttons()).not.toContain('Restrict');
  });
});

describe('UserActions restrict', () => {
  it('requires a reason and then calls the action', async () => {
    renderWithProviders(<UserActions user={active} />, { role: 'MODERATOR' });
    await userEvent.click(screen.getByRole('button', { name: 'Restrict' }));
    expect(screen.getByRole('dialog', { name: 'Restrict Jane Doe' })).toBeInTheDocument();
    const confirm = () =>
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Restrict' });
    await userEvent.click(confirm());
    expect(actions.restrictUserAction).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole('textbox'), 'Spam links in comments');
    await userEvent.click(confirm());
    await waitFor(() =>
      expect(actions.restrictUserAction).toHaveBeenCalledWith({
        id: 'u7',
        reason: 'Spam links in comments',
      }),
    );
  });
});

describe('UserActions – dialogs', () => {
  it('ban requires a reason and then calls the action', async () => {
    renderWithProviders(<UserActions user={active} />, { role: 'ADMIN' });
    await userEvent.click(screen.getByRole('button', { name: 'Ban' }));
    expect(screen.getByRole('dialog', { name: 'Ban Jane Doe' })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ban' }));
    expect(actions.banUserAction).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole('textbox'), 'Coordinated spam');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ban' }));
    await waitFor(() =>
      expect(actions.banUserAction).toHaveBeenCalledWith({ id: 'u7', reason: 'Coordinated spam' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('moderators must choose an end date to suspend', async () => {
    renderWithProviders(<UserActions user={active} />, { role: 'MODERATOR' });
    await userEvent.click(screen.getByRole('button', { name: 'Suspend' }));
    await userEvent.type(screen.getByLabelText(/^Reason/), 'Harassment of others');
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Suspend' }),
    );
    expect(actions.suspendUserAction).not.toHaveBeenCalled();
    expect(
      screen.getByText('Moderators can only suspend temporarily; choose an end date.'),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Suspend until/), {
      target: { value: '2099-01-01T10:00' },
    });
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Suspend' }),
    );
    await waitFor(() => expect(actions.suspendUserAction).toHaveBeenCalledTimes(1));
    const input = actions.suspendUserAction.mock.calls[0]![0];
    expect(input).toMatchObject({ id: 'u7', reason: 'Harassment of others' });
    expect(new Date(input.until).getUTCFullYear()).toBe(2099);
  });

  it('admins may suspend indefinitely (no until sent)', async () => {
    renderWithProviders(<UserActions user={active} />, { role: 'ADMIN' });
    await userEvent.click(screen.getByRole('button', { name: 'Suspend' }));
    await userEvent.type(screen.getByLabelText(/^Reason/), 'Severe abuse');
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Suspend' }),
    );
    await waitFor(() =>
      expect(actions.suspendUserAction).toHaveBeenCalledWith({ id: 'u7', reason: 'Severe abuse' }),
    );
  });

  it('shows the API error inside the dialog and keeps it open', async () => {
    actions.banUserAction.mockResolvedValue({
      ok: false,
      error: { code: 'FORBIDDEN', message: 'Not allowed.' },
    });
    renderWithProviders(<UserActions user={active} />, { role: 'ADMIN' });
    await userEvent.click(screen.getByRole('button', { name: 'Ban' }));
    await userEvent.type(screen.getByRole('textbox'), 'Coordinated spam');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ban' }));
    expect(await screen.findByText('Not allowed.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('restore takes an optional reason', async () => {
    renderWithProviders(<UserActions user={{ ...active, status: 'SUSPENDED' }} />, {
      role: 'ADMIN',
    });
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore' }),
    );
    await waitFor(() => expect(actions.restoreUserAction).toHaveBeenCalledWith({ id: 'u7' }));
  });

  it('change role only submits a different role and warns when editing yourself', async () => {
    renderWithProviders(<UserActions user={{ ...active, id: 'me', role: 'ADMIN' }} />, {
      role: 'SUPER_ADMIN',
    });
    await userEvent.click(screen.getByRole('button', { name: 'Change role' }));
    expect(screen.getByRole('note')).toHaveTextContent('You are changing your own role.');
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Change role' }),
    );
    expect(actions.changeUserRoleAction).not.toHaveBeenCalled();
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'MODERATOR');
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Change role' }),
    );
    await waitFor(() =>
      expect(actions.changeUserRoleAction).toHaveBeenCalledWith({ id: 'me', role: 'MODERATOR' }),
    );
  });
});

describe('localInputToIso', () => {
  it('converts datetime-local values to ISO instants and tolerates junk', () => {
    expect(localInputToIso('2099-01-01T10:00')).toMatch(/^2099-01-01T\d{2}:\d{2}:00\.000Z$/);
    expect(localInputToIso('')).toBeUndefined();
    expect(localInputToIso('nope')).toBeUndefined();
  });
});
