import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { directionOf } from '@/i18n/config';
import { I18nProvider } from '@/i18n/client';
import { getLocale } from '@/i18n/server';
import { ToastProvider } from '@/components/ui/toast';
import { THEME_INIT_SCRIPT } from '@/components/layout/theme';
import './globals.css';

const appName = process.env.NEXT_PUBLIC_APP_NAME || 'Nova';

export const metadata: Metadata = {
  title: { default: `${appName} Admin`, template: `%s · ${appName} Admin` },
  description: `${appName} moderation and administration dashboard`,
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'light dark',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [locale, nonce] = await Promise.all([
    getLocale(),
    headers().then((h) => h.get('x-nonce') ?? undefined),
  ]);
  return (
    <html lang={locale} dir={directionOf(locale)} suppressHydrationWarning>
      <head>
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
      </head>
      <body className="bg-canvas text-fg antialiased">
        <I18nProvider locale={locale}>
          <ToastProvider>{children}</ToastProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
