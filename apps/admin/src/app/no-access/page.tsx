import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/guards';
import { firstAllowedHref } from '@/lib/nav/nav-config';
import { getTranslator } from '@/i18n/server';
import { AppShell } from '@/components/layout/app-shell';
import { SessionProvider } from '@/components/layout/session-provider';
import { LinkButton } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('noAccess.title') };
}

/** Shown when a signed-in user opens an area their role does not grant (the API would answer 403). */
export default async function NoAccessPage() {
  const { user } = await requireSession();
  const t = await getTranslator();
  const home = firstAllowedHref(user.role);
  return (
    <SessionProvider user={user}>
      <AppShell>
        <EmptyState
          title={t('noAccess.title')}
          description={t('noAccess.description', {
            role: t.dynamic(`enums.role.${user.role}`, user.role),
          })}
          action={
            home ? (
              <LinkButton href={home} variant="primary">
                {t('noAccess.home')}
              </LinkButton>
            ) : undefined
          }
        />
      </AppShell>
    </SessionProvider>
  );
}
