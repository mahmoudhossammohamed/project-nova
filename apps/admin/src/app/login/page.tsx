import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth/guards';
import { getTranslator } from '@/i18n/server';
import { sanitizeReturnTo } from '@/lib/security/return-to';
import { LoginForm } from './login-form';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('auth.title') };
}

const REASONS = {
  idle: 'auth.reasonIdle',
  expired: 'auth.reasonExpired',
  'signed-out': 'auth.reasonSignedOut',
} as const;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const returnTo = sanitizeReturnTo(first(sp.returnTo));
  if (await getSession()) redirect(returnTo);

  const t = await getTranslator();
  const reason = first(sp.reason);
  const notice = reason && reason in REASONS ? t(REASONS[reason as keyof typeof REASONS]) : null;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <span
            aria-hidden="true"
            className="mx-auto mb-3 inline-flex size-12 items-center justify-center rounded-xl bg-brand text-xl font-bold text-brand-fg"
          >
            {(process.env.NEXT_PUBLIC_APP_NAME || 'Nova').slice(0, 1).toUpperCase()}
          </span>
          <h1 className="text-2xl font-semibold tracking-tight">{t('auth.title')}</h1>
          <p className="mt-1 text-sm text-muted">{t('auth.subtitle')}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-6 shadow-card">
          <LoginForm returnTo={returnTo} notice={notice} />
        </div>
        <p className="mt-4 text-center text-xs text-muted">{t('auth.footer')}</p>
      </div>
    </main>
  );
}
