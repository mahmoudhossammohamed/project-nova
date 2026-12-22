import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/client';
import { navigation } from '@/test/navigation-mock';
import { useServerAction } from './use-server-action';

vi.mock('next/navigation', async () => (await import('@/test/navigation-mock')).navigationModule);

const toast = { success: vi.fn(), error: vi.fn() };
const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nProvider locale="en">{children}</I18nProvider>
);
const fail = (code: string) => async () => ({
  ok: false as const,
  error: { code, message: 'nope' },
});

beforeEach(() => navigation.reset('/users'));

describe('useServerAction MFA enrolment redirect', () => {
  it('sends the user to the security page when the API demands MFA enrolment', async () => {
    const { result } = renderHook(() => useServerAction(fail('MFA_ENROLLMENT_REQUIRED'), toast), {
      wrapper,
    });
    await act(async () => {
      await result.current.run();
    });
    expect(navigation.replace).toHaveBeenCalledWith('/account/security?reason=mfa-required');
  });

  it('does not redirect when already on the security page, or for other errors', async () => {
    navigation.reset('/account/security');
    const onPage = renderHook(() => useServerAction(fail('MFA_ENROLLMENT_REQUIRED'), toast), {
      wrapper,
    });
    await act(async () => {
      await onPage.result.current.run();
    });
    navigation.pathname = '/users';
    expect(navigation.replace).not.toHaveBeenCalled();
    const other = renderHook(() => useServerAction(fail('MFA_INVALID'), toast), { wrapper });
    await act(async () => {
      await other.result.current.run();
    });
    expect(navigation.replace).not.toHaveBeenCalled();
  });
});
