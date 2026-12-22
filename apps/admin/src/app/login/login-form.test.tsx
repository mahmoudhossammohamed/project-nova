import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { LoginForm } from './login-form';

const login = vi.hoisted(() => vi.fn());
vi.mock('@/actions/auth', () => ({ loginAction: login }));

beforeEach(() => login.mockReset().mockResolvedValue({}));

describe('LoginForm', () => {
  it('submits the credentials and the sanitised return target', async () => {
    renderWithProviders(<LoginForm returnTo="/moderation/cases" notice={null} />);
    await userEvent.type(screen.getByLabelText(/Email or username/i), 'jane');
    await userEvent.type(screen.getByLabelText(/Password/i), 'pw-123456');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    await waitFor(() => expect(login).toHaveBeenCalled());
    const data = login.mock.calls[0]![1] as FormData;
    expect(data.get('identifier')).toBe('jane');
    expect(data.get('password')).toBe('pw-123456');
    expect(data.get('returnTo')).toBe('/moderation/cases');
  });

  it('shows the generic invalid-credentials error and keeps the identifier but not the password', async () => {
    login.mockResolvedValue({ error: 'invalid', identifier: 'jane' });
    renderWithProviders(<LoginForm returnTo="/" notice={null} />);
    await userEvent.type(screen.getByLabelText(/Email or username/i), 'jane');
    await userEvent.type(screen.getByLabelText(/Password/i), 'pw-123456');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Those credentials are not valid for this dashboard.',
    );
    expect(screen.getByLabelText(/Email or username/i)).toHaveValue('jane');
    expect(screen.getByLabelText(/Password/i)).toHaveValue('');
  });

  it('renders field validation errors and the sign-out notice', async () => {
    login.mockResolvedValue({
      error: 'validation',
      fieldErrors: { identifier: 'validation.required' },
      identifier: '',
    });
    renderWithProviders(<LoginForm returnTo="/" notice="You have been signed out." />);
    expect(screen.getByRole('status')).toHaveTextContent('You have been signed out.');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByLabelText(/Email or username/i)).toBeInvalid();
    expect(screen.queryByText('You have been signed out.')).not.toBeInTheDocument();
  });

  describe('two-factor step', () => {
    async function reachCodeStep() {
      login.mockResolvedValueOnce({ error: 'mfa_required', identifier: 'jane', mfa: true });
      renderWithProviders(<LoginForm returnTo="/moderation/cases" notice={null} />);
      await userEvent.type(screen.getByLabelText(/Email or username/i), 'jane');
      await userEvent.type(screen.getByLabelText(/Password/i), 'pw-123456');
      await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
      return screen.findByLabelText(/Authenticator code/i);
    }

    it('asks for the code after MFA_REQUIRED and re-submits it with the credentials', async () => {
      const code = await reachCodeStep();
      expect(screen.getByRole('status')).toHaveTextContent(/6-digit code/i);
      // The password is not kept between the two requests: it has to be entered again.
      expect(screen.getByLabelText(/^Password/i)).toHaveValue('');
      await userEvent.type(screen.getByLabelText(/^Password/i), 'pw-123456');
      await userEvent.type(code, '123456');
      await userEvent.click(screen.getByRole('button', { name: /verify and sign in/i }));
      await waitFor(() => expect(login).toHaveBeenCalledTimes(2));
      const data = login.mock.calls[1]![1] as FormData;
      expect(data.get('identifier')).toBe('jane');
      expect(data.get('password')).toBe('pw-123456');
      expect(data.get('mfaCode')).toBe('123456');
      expect(data.get('recoveryCode')).toBeNull();
      expect(data.get('returnTo')).toBe('/moderation/cases');
    });

    it('can switch to a recovery code and back to a different account', async () => {
      await reachCodeStep();
      login.mockResolvedValueOnce({ error: 'mfa_invalid', identifier: 'jane', mfa: true });
      await userEvent.click(screen.getByRole('button', { name: /use a recovery code/i }));
      await userEvent.type(screen.getByLabelText(/^Password/i), 'pw-123456');
      await userEvent.type(screen.getByLabelText(/Recovery code/i), 'abcd-efgh');
      await userEvent.click(screen.getByRole('button', { name: /verify and sign in/i }));
      await waitFor(() => expect(login).toHaveBeenCalledTimes(2));
      const data = login.mock.calls[1]![1] as FormData;
      expect(data.get('recoveryCode')).toBe('abcd-efgh');
      expect(data.get('mfaCode')).toBeNull();

      await userEvent.click(screen.getByRole('button', { name: /different account/i }));
      expect(await screen.findByLabelText(/Email or username/i)).toBeInTheDocument();
      expect(screen.queryByLabelText(/Recovery code/i)).not.toBeInTheDocument();
    });

    it('shows a specific message for a wrong code', async () => {
      const code = await reachCodeStep();
      login.mockResolvedValueOnce({ error: 'mfa_invalid', identifier: 'jane', mfa: true });
      await userEvent.type(screen.getByLabelText(/^Password/i), 'pw-123456');
      await userEvent.type(code, '000000');
      await userEvent.click(screen.getByRole('button', { name: /verify and sign in/i }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/code is not valid/i);
      expect(screen.getByLabelText(/Authenticator code/i)).toBeInTheDocument();
    });
  });
});
