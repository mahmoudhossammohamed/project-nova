import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Permission } from '@nova/shared-contracts';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { PanelSkeleton } from '@/components/ui/skeleton';
import { TabNav } from '@/components/ui/tabs';
import { StatusPill, Badge } from '@/components/ui/badge';
import { Avatar } from '@/components/ui/user-cell';
import { UserActions } from '@/components/users/user-actions';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import type { SearchParams } from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';
import { UserActivityTab, UserModerationTab, UserOverviewTab } from './user-tabs';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  return { title: `${(await getTranslator())('users.title')} · ${id.slice(0, 8)}` };
}

const TABS = ['overview', 'moderation', 'activity'] as const;

export default async function UserDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  await requirePermission(Permission.USERS_READ);
  const [{ id }, sp, t] = await Promise.all([params, searchParams, getTranslator()]);
  const result = await load((api) => api.users.get(id));
  if (!result.ok) {
    if (result.error.status === 404) notFound();
    return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  }
  const user = result.data;
  const rawTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const tab = (TABS as readonly string[]).includes(rawTab ?? '')
    ? (rawTab as (typeof TABS)[number])
    : 'overview';
  const name = user.displayName || user.username;

  return (
    <>
      <PageHeader
        title={name}
        description={`@${user.username}`}
        badge={
          <>
            <StatusPill kind="userStatus" value={user.status} />
            <StatusPill kind="role" value={user.role} />
            {user.isVerified ? <Badge tone="info">{t('common.verified')}</Badge> : null}
          </>
        }
        actions={
          <UserActions
            user={{
              id: user.id,
              name,
              status: user.status,
              role: user.role,
              isVerified: user.isVerified,
            }}
          />
        }
      />
      <div className="mb-6 flex items-center gap-4">
        <Avatar user={user} size="lg" />
        <p className="text-sm text-muted">{user.email}</p>
      </div>
      <TabNav
        label={name}
        defaultId="overview"
        tabs={TABS.map((id) => ({ id, label: t(`users.tabs.${id}`) }))}
      />
      <div className="mt-6">
        {tab === 'overview' ? <UserOverviewTab user={user} /> : null}
        {tab === 'moderation' ? <UserModerationTab user={user} /> : null}
        {tab === 'activity' ? (
          <Suspense
            key={JSON.stringify(sp)}
            fallback={<PanelSkeleton label={t('common.loading')} />}
          >
            <UserActivityTab id={user.id} sp={sp} />
          </Suspense>
        ) : null}
      </div>
    </>
  );
}
