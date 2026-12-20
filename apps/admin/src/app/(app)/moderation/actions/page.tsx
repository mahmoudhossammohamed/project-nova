import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { Permission } from '@nova/shared-contracts';
import { targetHref } from '@/components/moderation/history-items';
import { StatusPill } from '@/components/ui/badge';
import { DataTable, type Column } from '@/components/ui/data-table';
import { DateTime } from '@/components/ui/datetime';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { TableSkeleton } from '@/components/ui/skeleton';
import { MODERATION_ACTION_TYPES } from '@/lib/api/enums';
import type { ModerationActionView } from '@/lib/api/schemas';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import { parseListParams, plainParams, toApiQuery, type SearchParams } from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('actions.title') };
}

const SPEC = {
  filters: ['action'],
  sorts: ['createdAt'],
  defaultSort: 'createdAt',
  defaultOrder: 'desc',
  searchable: false,
} as const;

export default async function ActionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requirePermission(Permission.MODERATION_REVIEW);
  const t = await getTranslator();
  const sp = await searchParams;
  return (
    <>
      <PageHeader title={t('actions.title')} description={t('actions.subtitle')} />
      <FilterBar
        filters={[
          {
            type: 'select',
            param: 'action',
            label: t('actions.filters.action'),
            options: MODERATION_ACTION_TYPES.map((v) => ({
              value: v,
              label: t.dynamic(`enums.actionType.${v}`, v),
            })),
          },
        ]}
      />
      <Suspense
        key={JSON.stringify(plainParams(sp))}
        fallback={<TableSkeleton columns={5} label={t('common.loading')} />}
      >
        <ActionsTable sp={sp} />
      </Suspense>
    </>
  );
}

async function ActionsTable({ sp }: { sp: SearchParams }) {
  const t = await getTranslator();
  const params = parseListParams(sp, SPEC);
  const result = await load((api) => api.moderation.actions(toApiQuery(params)));
  if (!result.ok) return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  const { items, ...pagination } = result.data;

  const columns: Column<ModerationActionView>[] = [
    {
      key: 'action',
      header: t('actions.columns.action'),
      cell: (a) => <StatusPill kind="actionType" value={a.action} />,
    },
    {
      key: 'moderator',
      header: t('actions.columns.moderator'),
      hideBelow: 'sm',
      cell: (a) => <span>@{a.moderator.username}</span>,
    },
    {
      key: 'target',
      header: t('actions.columns.target'),
      cell: (a) => {
        const href = targetHref(a.targetType, a.targetId);
        const text = a.targetUser
          ? `@${a.targetUser.username}`
          : a.targetType
            ? `${t.dynamic(`enums.targetType.${a.targetType}`, a.targetType)} · ${a.targetId}`
            : null;
        if (!text) return <span className="text-muted">—</span>;
        return href ? (
          <Link href={href} className="text-brand hover:underline">
            {text}
          </Link>
        ) : (
          <span>{text}</span>
        );
      },
    },
    {
      key: 'reason',
      header: t('actions.columns.reason'),
      hideBelow: 'md',
      cell: (a) => <span className="line-clamp-2 max-w-80 break-words">{a.reason ?? '—'}</span>,
    },
    {
      key: 'case',
      header: t('actions.columns.case'),
      hideBelow: 'lg',
      cell: (a) =>
        a.caseId ? (
          <Link
            href={`/moderation/cases/${encodeURIComponent(a.caseId)}`}
            className="text-brand hover:underline"
          >
            {a.caseId.slice(0, 8)}
          </Link>
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      key: 'when',
      header: t('actions.columns.when'),
      sortKey: 'createdAt',
      cell: (a) => <DateTime value={a.createdAt} />,
    },
  ];

  return (
    <DataTable
      caption={t('actions.title')}
      columns={columns}
      rows={items}
      rowKey={(a) => a.id}
      sort={{ sort: params.sort, order: params.order }}
      pagination={pagination}
      empty={
        <EmptyState title={t('actions.empty.title')} description={t('actions.empty.description')} />
      }
    />
  );
}
