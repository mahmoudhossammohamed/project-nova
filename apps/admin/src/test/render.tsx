import { render, type RenderOptions } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { SessionProvider, type SessionUserView } from '@/components/layout/session-provider';
import { ToastProvider } from '@/components/ui/toast';
import { I18nProvider } from '@/i18n/client';
import type { Locale } from '@/i18n/config';

export const staff = (role: SessionUserView['role']): SessionUserView => ({
  id: 'me',
  username: 'staff',
  displayName: 'Staff Member',
  email: 'staff@example.com',
  role,
});

export function renderWithProviders(
  ui: ReactElement,
  options: { role?: SessionUserView['role']; locale?: Locale } & Omit<
    RenderOptions,
    'wrapper'
  > = {},
) {
  const { role = 'ADMIN', locale = 'en', ...rest } = options;
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider locale={locale}>
      <SessionProvider user={staff(role)}>
        <ToastProvider>{children}</ToastProvider>
      </SessionProvider>
    </I18nProvider>
  );
  return render(ui, { wrapper: Wrapper, ...rest });
}
