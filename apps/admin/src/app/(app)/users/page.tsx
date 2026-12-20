import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Permission, USER_ROLES } from '@nova/shared-contracts';
import { DataTable, type Column } from '@/components/ui/data-table';
import { DateTime } from '@/components/ui/datetime';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { TableSkeleton } from '@/components/ui/skeleton';
import { StatusPill } from '@/components/ui/badge';
import { UserCell } from '@/components/ui/user-cell';
import { USER_STATUSES } from '@/lib/api/enums';
import type { AdminUserRow } from '@/lib/api/schemas';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import { formatNumber } from '@/lib/format';
import { parseListParams, plainParams, toApiQuery, type SearchParams } from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('users.title') };
}

const SPEC = {
  filters: ['status', 'role', 'verified'],
  sorts: ['createdAt', 'lastActiveAt', 'followersCount', 'videosCount', 'username'],
  defaultSort: 'createdAt',
  defaultOrder: 'desc',
} as const;

export default async function UsersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requirePermission(Permission.USERS_READ);
  const t = await getTranslator();
  const sp = await searchParams;
  const label = (kind: string, v: string) => t.dynamic(`enums.${kind}.${v}`, v);

  return (
    <>
      <PageHeader title={t('users.title')} description={t('users.subtitle')} />
      <FilterBar
        search={{ placeholder: t('users.searchPlaceholder'), label: t('common.search') }}
        filters={[
          {
            type: 'select',
            param: 'status',
            label: t('users.filters.status'),
            options: USER_STATUSES.map((v) => ({ value: v, label: label('userStatus', v) })),
          },
          {
            type: 'select',
            param: 'role',
            label: t('users.filters.role'),
            options: USER_ROLES.map((v) => ({ value: v, label: label('role', v) })),
          },
          {
            type: 'select',
            param: 'verified',
            label: t('users.filters.verified'),
            options: [
              { value: 'true', label: t('users.filters.verifiedOnly') },
              { value: 'false', label: t('users.filters.unverifiedOnly') },
            ],
          },
        ]}
      />
      <Suspense
        key={JSON.stringify(plainParams(sp))}
        fallback={<TableSkeleton columns={6} label={t('common.loading')} />}
      >
        <UsersTable sp={sp} />
      </Suspense>
    </>
  );
}

async function UsersTable({ sp }: { sp: SearchParams }) {
  const t = await getTranslator();
  const params = parseListParams(sp, SPEC);
  const result = await load((api) => api.users.list(toApiQuery(params)));
  if (!result.ok) return <ErrorState error={result.error} title={t('users.error')} />;
  const { items, ...pagination } = result.data;

  const columns: Column<AdminUserRow>[] = [
    {
      key: 'user',
      header: t('users.columns.user'),
      sortKey: 'username',
      cell: (u) => <UserCell user={u} link={false} />,
    },
    {
      key: 'email',
      header: t('users.columns.email'),
      hideBelow: 'lg',
      cell: (u) => <span className="text-muted">{u.email}</span>,
    },
    {
      key: 'role',
      header: t('users.columns.role'),
      hideBelow: 'md',
      cell: (u) => <StatusPill kind="role" value={u.role} />,
    },
    {
      key: 'status',
      header: t('users.columns.status'),
      cell: (u) => <StatusPill kind="userStatus" value={u.status} />,
    },
    {
      key: 'followers',
      header: t('users.columns.followers'),
      sortKey: 'followersCount',
      align: 'end',
      hideBelow: 'lg',
      cell: (u) => formatNumber(u.followersCount, t.locale),
    },
    {
      key: 'videos',
      header: t('users.columns.videos'),
      sortKey: 'videosCount',
      align: 'end',
      hideBelow: 'lg',
      cell: (u) => formatNumber(u.videosCount, t.locale),
    },
    {
      key: 'lastActive',
      header: t('users.columns.lastActive'),
      sortKey: 'lastActiveAt',
      hideBelow: 'md',
      cell: (u) => <DateTime value={u.lastActiveAt} fallback={t('common.never')} />,
    },
    {
      key: 'joined',
      header: t('users.columns.joined'),
      sortKey: 'createdAt',
      hideBelow: 'sm',
      cell: (u) => <DateTime value={u.createdAt} dateOnly />,
    },
  ];

  return (
    <DataTable
      caption={t('users.title')}
      columns={columns}
      rows={items}
      rowKey={(u) => u.id}
      rowHref={(u) => `/users/${encodeURIComponent(u.id)}`}
      sort={{ sort: params.sort, order: params.order }}
      pagination={pagination}
      empty={
        <EmptyState title={t('users.empty.title')} description={t('users.empty.description')} />
      }
    />
  );
}
