import Link from 'next/link';
import { getTranslator } from '@/i18n/server';
import { buttonClasses } from '@/components/ui/button';

export default async function NotFound() {
  const t = await getTranslator();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-5xl font-bold text-brand">404</p>
      <h1 className="text-xl font-semibold">{t('errors.notFound')}</h1>
      <p className="max-w-md text-sm text-muted">{t('errors.notFoundDescription')}</p>
      <Link href="/" className={buttonClasses('primary')}>
        {t('noAccess.home')}
      </Link>
    </main>
  );
}
