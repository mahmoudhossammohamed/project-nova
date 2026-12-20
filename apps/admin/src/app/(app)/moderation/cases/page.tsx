import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Permission } from '@nova/shared-contracts';
import { Badge, StatusPill } from '@/components/ui/badge';
import { priorityTone } from '@/components/ui/tones';
import { LinkButton } from '@/components/ui/button';
import { DataTable, type Column } from '@/components/ui/data-table';
import { DateTime } from '@/components/ui/datetime';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { TableSkeleton } from '@/components/ui/skeleton';
import { UserCell } from '@/components/ui/user-cell';
import { CASE_STATUSES, REPORT_TARGET_TYPES } from '@/lib/api/enums';
import type { ModerationCaseRow } from '@/lib/api/schemas';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import { formatNumber } from '@/lib/format';
import {
  buildHref,
  parseListParams,
  plainParams,
  toApiQuery,
  type SearchParams,
} from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('cases.title') };
}

const SPEC = {
  filters: ['status', 'targetType', 'assigneeId', 'priority'],
  sorts: ['priority', 'createdAt', 'reportsCount'],
  defaultSort: 'priority',
  defaultOrder: 'desc',
  searchable: false,
} as const;

export default async function CasesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const session = await requirePermission(Permission.MODERATION_REVIEW);
  const t = await getTranslator();
  const sp = await searchParams;
  const label = (kind: string, v: string) => t.dynamic(`enums.${kind}.${v}`, v);
  const mine = plainParams(sp).assigneeId === session.user.id;

  return (
    <>
      <PageHeader
        title={t('cases.title')}
        description={t('cases.subtitle')}
        actions={
          <LinkButton
            size="sm"
            variant={mine ? 'primary' : 'secondary'}
            href={buildHref('/moderation/cases', sp, { assigneeId: mine ? null : session.user.id })}
            aria-pressed={mine}
          >
            {t('cases.filters.assignedToMe')}
          </LinkButton>
        }
      />
      <FilterBar
        filters={[
          {
            type: 'select',
            param: 'status',
            label: t('cases.filters.status'),
            options: CASE_STATUSES.map((v) => ({ value: v, label: label('caseStatus', v) })),
          },
          {
            type: 'select',
            param: 'targetType',
            label: t('cases.filters.targetType'),
            options: REPORT_TARGET_TYPES.map((v) => ({ value: v, label: label('targetType', v) })),
          },
          {
            type: 'text',
            param: 'assigneeId',
            label: t('cases.filters.assignee'),
            placeholder: t('cases.filters.assigneePlaceholder'),
          },
          {
            type: 'number',
            param: 'priority',
            label: t('cases.filters.priority'),
            placeholder: t('cases.filters.priorityPlaceholder'),
          },
        ]}
      />
      <Suspense
        key={JSON.stringify(plainParams(sp))}
        fallback={<TableSkeleton columns={6} label={t('common.loading')} />}
      >
        <CasesTable sp={sp} />
      </Suspense>
    </>
  );
}

async function CasesTable({ sp }: { sp: SearchParams }) {
  const t = await getTranslator();
  const params = parseListParams(sp, SPEC);
  const result = await load((api) => api.moderation.cases(toApiQuery(params)));
  if (!result.ok) return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  const { items, ...pagination } = result.data;

  const columns: Column<ModerationCaseRow>[] = [
    {
      key: 'target',
      header: t('cases.columns.target'),
      cell: (c) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill kind="targetType" value={c.targetType} />
            <span className="truncate font-medium">
              {c.preview?.title ?? c.preview?.excerpt ?? c.targetId}
            </span>
          </div>
          {c.targetUser ? (
            <p className="mt-0.5 text-xs text-muted">@{c.targetUser.username}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: 'priority',
      header: t('cases.columns.priority'),
      sortKey: 'priority',
      cell: (c) => (
        <Badge tone={priorityTone(c.priority)}>{t('cases.priority', { n: c.priority })}</Badge>
      ),
    },
    {
      key: 'status',
      header: t('cases.columns.status'),
      cell: (c) => <StatusPill kind="caseStatus" value={c.status} />,
    },
    {
      key: 'reports',
      header: t('cases.columns.reports'),
      sortKey: 'reportsCount',
      align: 'end',
      hideBelow: 'sm',
      cell: (c) => formatNumber(c.reportsCount, t.locale),
    },
    {
      key: 'flags',
      header: t('cases.columns.flags'),
      align: 'end',
      hideBelow: 'md',
      cell: (c) => formatNumber(c.flagsCount, t.locale),
    },
    {
      key: 'assignee',
      header: t('cases.columns.assignee'),
      hideBelow: 'lg',
      cell: (c) =>
        c.assignee ? (
          <UserCell user={c.assignee} link={false} />
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      key: 'opened',
      header: t('cases.columns.opened'),
      sortKey: 'createdAt',
      hideBelow: 'md',
      cell: (c) => <DateTime value={c.createdAt} />,
    },
  ];

  return (
    <DataTable
      caption={t('cases.title')}
      columns={columns}
      rows={items}
      rowKey={(c) => c.id}
      rowHref={(c) => `/moderation/cases/${encodeURIComponent(c.id)}`}
      sort={{ sort: params.sort, order: params.order }}
      pagination={pagination}
      empty={
        <EmptyState title={t('cases.empty.title')} description={t('cases.empty.description')} />
      }
    />
  );
}
