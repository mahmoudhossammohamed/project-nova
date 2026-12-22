import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { navigation } from '@/test/navigation-mock';
import { renderWithProviders } from '@/test/render';
import { SecurityPanel } from './security-panel';

const actions = vi.hoisted(() => ({
  startMfaSetupAction: vi.fn(),
  enableMfaAction: vi.fn(),
  disableMfaAction: vi.fn(),
  regenerateRecoveryCodesAction: vi.fn(),
}));
vi.mock('@/actions/security', () => actions);
vi.mock('next/navigation', async () => (await import('@/test/navigation-mock')).navigationModule);

const setup = {
  secret: 'JBSWY3DPEHPK3PXP',
  otpauthUri: 'otpauth://totp/Nova:staff?secret=JBSWY3DPEHPK3PXP&issuer=Nova',
  issuer: 'Nova',
  accountName: 'staff',
};

beforeEach(() => {
  navigation.reset('/account/security');
  for (const fn of Object.values(actions)) fn.mockReset();
});

describe('SecurityPanel enrolment', () => {
  it('shows the manual key and otpauth URI, then the recovery codes once after confirming a code', async () => {
    actions.startMfaSetupAction.mockResolvedValue({ ok: true, data: setup });
    actions.enableMfaAction.mockResolvedValue({
      ok: true,
      data: { recoveryCodes: ['aaaa-bbbb-cccc', 'dddd-eeee-ffff'] },
    });
    renderWithProviders(<SecurityPanel status={{ enabled: false, recoveryCodesRemaining: 0 }} />, {
      role: 'SUPPORT',
    });
    expect(screen.getByText('Not enabled')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /set up authenticator app/i }));
    expect(await screen.findByText(setup.secret)).toBeInTheDocument();
    expect(screen.getByText(setup.otpauthUri)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/Authenticator code/i), '123456');
    await userEvent.click(screen.getByRole('button', { name: /verify and turn on/i }));
    await waitFor(() => expect(actions.enableMfaAction).toHaveBeenCalledWith({ code: '123456' }));

    const codes = await screen.findByRole('list', { name: 'Recovery codes' });
    expect(
      within(codes)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['aaaa-bbbb-cccc', 'dddd-eeee-ffff']);
    expect(screen.getByRole('note')).toHaveTextContent(/only once/i);
    expect(screen.getByText('Enabled')).toBeInTheDocument();
    expect(screen.queryByText(setup.secret)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /i have saved these codes/i }));
    expect(screen.queryByText('aaaa-bbbb-cccc')).not.toBeInTheDocument();
  });

  it('keeps the enrolment open and shows the error for a wrong code', async () => {
    actions.startMfaSetupAction.mockResolvedValue({ ok: true, data: setup });
    actions.enableMfaAction.mockResolvedValue({
      ok: false,
      error: { code: 'MFA_INVALID', message: 'That code is not valid.' },
    });
    renderWithProviders(<SecurityPanel status={{ enabled: false, recoveryCodesRemaining: 0 }} />);
    await userEvent.click(screen.getByRole('button', { name: /set up authenticator app/i }));
    await userEvent.type(await screen.findByLabelText(/Authenticator code/i), '000000');
    await userEvent.click(screen.getByRole('button', { name: /verify and turn on/i }));
    expect(await screen.findByText('That code is not valid.')).toBeInTheDocument();
    expect(screen.getByText(setup.secret)).toBeInTheDocument();
  });
});

describe('SecurityPanel when enabled', () => {
  const enabled = { enabled: true, recoveryCodesRemaining: 7 };

  it('regenerates recovery codes after asking for the password and a code', async () => {
    actions.regenerateRecoveryCodesAction.mockResolvedValue({
      ok: true,
      data: { recoveryCodes: ['new1-new1'] },
    });
    renderWithProviders(<SecurityPanel status={enabled} />);
    expect(screen.getByText('7')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /generate new recovery codes/i }));
    await userEvent.type(screen.getByLabelText(/^Password/), 'pw-123456');
    await userEvent.type(screen.getByLabelText(/Authenticator code/i), '123456');
    await userEvent.click(
      within(screen.getByRole('form', { name: /generate new recovery codes/i })).getByRole(
        'button',
        { name: /generate new recovery codes/i },
      ),
    );
    await waitFor(() =>
      expect(actions.regenerateRecoveryCodesAction).toHaveBeenCalledWith({
        password: 'pw-123456',
        mfaCode: '123456',
      }),
    );
    expect(await screen.findByText('new1-new1')).toBeInTheDocument();
  });

  it('turns MFA off with a recovery code and clears the secrets from the form', async () => {
    actions.disableMfaAction.mockResolvedValue({
      ok: false,
      error: { code: 'INVALID_CREDENTIALS', message: 'The password is incorrect.' },
    });
    renderWithProviders(<SecurityPanel status={enabled} />);
    await userEvent.click(
      screen.getByRole('button', { name: /turn off two-factor authentication/i }),
    );
    await userEvent.click(screen.getByRole('button', { name: /use a recovery code/i }));
    await userEvent.type(screen.getByLabelText(/^Password/), 'wrong');
    await userEvent.type(screen.getByLabelText(/Recovery code/i), 'abcd-efgh');
    await userEvent.click(
      within(screen.getByRole('form', { name: /turn off/i })).getByRole('button', {
        name: /turn off two-factor authentication/i,
      }),
    );
    await waitFor(() =>
      expect(actions.disableMfaAction).toHaveBeenCalledWith({
        password: 'wrong',
        recoveryCode: 'abcd-efgh',
      }),
    );
    expect(await screen.findByText('The password is incorrect.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Password/)).toHaveValue('');
    expect(screen.getByLabelText(/Recovery code/i)).toHaveValue('');
    expect(screen.getByText('Enabled')).toBeInTheDocument();
  });

  it('shows the status as not enabled after a successful disable', async () => {
    actions.disableMfaAction.mockResolvedValue({ ok: true, data: undefined });
    renderWithProviders(<SecurityPanel status={enabled} />);
    await userEvent.click(
      screen.getByRole('button', { name: /turn off two-factor authentication/i }),
    );
    await userEvent.type(screen.getByLabelText(/^Password/), 'pw-123456');
    await userEvent.type(screen.getByLabelText(/Authenticator code/i), '123456');
    await userEvent.click(
      within(screen.getByRole('form', { name: /turn off/i })).getByRole('button', {
        name: /turn off two-factor authentication/i,
      }),
    );
    expect(await screen.findByText('Not enabled')).toBeInTheDocument();
  });
});
