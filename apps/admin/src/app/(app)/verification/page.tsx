import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Permission, hasPermission } from '@nova/shared-contracts';
import { VerificationReview } from '@/components/verification/verification-review';
import { Badge, StatusPill } from '@/components/ui/badge';
import { LinkButton } from '@/components/ui/button';
import { DataTable, type Column } from '@/components/ui/data-table';
import { DateTime } from '@/components/ui/datetime';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { TableSkeleton } from '@/components/ui/skeleton';
import { UserCell } from '@/components/ui/user-cell';
import { VERIFICATION_STATUSES } from '@/lib/api/enums';
import type { VerificationRequestView } from '@/lib/api/schemas';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import {
  buildHref,
  parseListParams,
  plainParams,
  toApiQuery,
  type SearchParams,
} from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('verification.title') };
}

const SPEC = {
  filters: ['status'],
  sorts: ['createdAt'],
  defaultSort: 'createdAt',
  defaultOrder: 'desc',
  searchable: false,
} as const;

export default async function VerificationPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const session = await requirePermission(Permission.VERIFICATION_REVIEW);
  const t = await getTranslator();
  const sp = await searchParams;
  const pendingOnly = plainParams(sp).status === 'PENDING';
  return (
    <>
      <PageHeader
        title={t('verification.title')}
        description={t('verification.subtitle')}
        actions={
          <LinkButton
            size="sm"
            variant={pendingOnly ? 'primary' : 'secondary'}
            href={buildHref('/verification', sp, { status: pendingOnly ? null : 'PENDING' })}
            aria-pressed={pendingOnly}
          >
            {t('verification.filters.pendingOnly')}
          </LinkButton>
        }
      />
      <FilterBar
        filters={[
          {
            type: 'select',
            param: 'status',
            label: t('verification.filters.status'),
            options: VERIFICATION_STATUSES.map((v) => ({
              value: v,
              label: t.dynamic(`enums.verificationStatus.${v}`, v),
            })),
          },
        ]}
      />
      <Suspense
        key={JSON.stringify(plainParams(sp))}
        fallback={<TableSkeleton columns={6} label={t('common.loading')} />}
      >
        <VerificationTable
          sp={sp}
          canReview={hasPermission(session.user.role, Permission.VERIFICATION_REVIEW)}
        />
      </Suspense>
    </>
  );
}

async function VerificationTable({ sp, canReview }: { sp: SearchParams; canReview: boolean }) {
  const t = await getTranslator();
  const params = parseListParams(sp, SPEC);
  const result = await load((api) => api.verification.list(toApiQuery(params)));
  if (!result.ok) return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  const { items, ...pagination } = result.data;

  const columns: Column<VerificationRequestView>[] = [
    {
      key: 'user',
      header: t('verification.columns.user'),
      cell: (r) => <UserCell user={r.user} link={false} />,
    },
    {
      key: 'category',
      header: t('verification.columns.category'),
      hideBelow: 'md',
      cell: (r) => r.category ?? <span className="text-muted">—</span>,
    },
    {
      key: 'status',
      header: t('verification.columns.status'),
      cell: (r) => (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <StatusPill kind="verificationStatus" value={r.status} />
          {r.isAppeal ? <Badge tone="brand">{t('verification.appeal')}</Badge> : null}
        </span>
      ),
    },
    {
      key: 'submitted',
      header: t('verification.columns.submitted'),
      sortKey: 'createdAt',
      hideBelow: 'sm',
      cell: (r) => <DateTime value={r.createdAt} />,
    },
    {
      key: 'expires',
      header: t('verification.columns.expires'),
      hideBelow: 'lg',
      cell: (r) => <DateTime value={r.expiresAt} dateOnly />,
    },
    {
      key: 'reviewer',
      header: t('verification.columns.reviewer'),
      hideBelow: 'lg',
      cell: (r) => (r.reviewer ? `@${r.reviewer.username}` : <span className="text-muted">—</span>),
    },
  ];

  return (
    <DataTable
      caption={t('verification.title')}
      columns={columns}
      rows={items}
      rowKey={(r) => r.id}
      sort={{ sort: params.sort, order: params.order }}
      pagination={pagination}
      rowActions={(r) => <VerificationReview request={r} canReview={canReview} />}
      actionsLabel={t('verification.columns.review')}
      empty={
        <EmptyState
          title={t('verification.empty.title')}
          description={t('verification.empty.description')}
        />
      }
    />
  );
}
