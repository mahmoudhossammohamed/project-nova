import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Permission } from '@nova/shared-contracts';
import { AppealReview } from '@/components/moderation/appeal-review';
import { StatusPill } from '@/components/ui/badge';
import { DataTable, type Column } from '@/components/ui/data-table';
import { DateTime } from '@/components/ui/datetime';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { TableSkeleton } from '@/components/ui/skeleton';
import { UserCell } from '@/components/ui/user-cell';
import { APPEAL_STATUSES } from '@/lib/api/enums';
import type { AppealView } from '@/lib/api/schemas';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import { parseListParams, plainParams, toApiQuery, type SearchParams } from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('appeals.title') };
}

const SPEC = {
  filters: ['status'],
  sorts: ['createdAt'],
  defaultSort: 'createdAt',
  defaultOrder: 'desc',
  searchable: false,
} as const;

export default async function AppealsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requirePermission(Permission.MODERATION_REVIEW);
  const t = await getTranslator();
  const sp = await searchParams;
  return (
    <>
      <PageHeader title={t('appeals.title')} description={t('appeals.subtitle')} />
      <FilterBar
        filters={[
          {
            type: 'select',
            param: 'status',
            label: t('appeals.filters.status'),
            options: APPEAL_STATUSES.map((v) => ({
              value: v,
              label: t.dynamic(`enums.appealStatus.${v}`, v),
            })),
          },
        ]}
      />
      <Suspense
        key={JSON.stringify(plainParams(sp))}
        fallback={<TableSkeleton columns={5} label={t('common.loading')} />}
      >
        <AppealsTable sp={sp} />
      </Suspense>
    </>
  );
}

async function AppealsTable({ sp }: { sp: SearchParams }) {
  const t = await getTranslator();
  const params = parseListParams(sp, SPEC);
  const result = await load((api) => api.moderation.appeals(toApiQuery(params)));
  if (!result.ok) return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  const { items, ...pagination } = result.data;

  const columns: Column<AppealView>[] = [
    { key: 'user', header: t('appeals.columns.user'), cell: (a) => <UserCell user={a.user} /> },
    {
      key: 'decision',
      header: t('appeals.columns.decision'),
      hideBelow: 'md',
      cell: (a) => (
        <div className="space-y-0.5">
          <StatusPill kind="actionType" value={a.action.action} />
          {a.action.reason ? (
            <p className="line-clamp-1 max-w-64 text-xs text-muted">{a.action.reason}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: 'message',
      header: t('appeals.columns.message'),
      hideBelow: 'sm',
      cell: (a) => <span className="line-clamp-2 max-w-80 break-words">{a.message}</span>,
    },
    {
      key: 'status',
      header: t('appeals.columns.status'),
      cell: (a) => (
        <div className="space-y-0.5">
          <StatusPill kind="appealStatus" value={a.status} />
          {a.reviewer ? (
            <p className="text-xs text-muted">
              {t('appeals.dialogs.reviewedBy', { name: `@${a.reviewer.username}` })}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: 'submitted',
      header: t('appeals.columns.submitted'),
      sortKey: 'createdAt',
      hideBelow: 'md',
      cell: (a) => <DateTime value={a.createdAt} />,
    },
  ];

  return (
    <DataTable
      caption={t('appeals.title')}
      columns={columns}
      rows={items}
      rowKey={(a) => a.id}
      sort={{ sort: params.sort, order: params.order }}
      pagination={pagination}
      rowActions={(a) => <AppealReview appeal={a} />}
      actionsLabel={t('appeals.columns.review')}
      empty={
        <EmptyState title={t('appeals.empty.title')} description={t('appeals.empty.description')} />
      }
    />
  );
}
