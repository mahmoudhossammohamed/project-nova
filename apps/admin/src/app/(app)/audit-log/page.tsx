import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Permission } from '@nova/shared-contracts';
import { AuditDetails } from '@/components/system/audit-details';
import { StatusPill } from '@/components/ui/badge';
import { DataTable, type Column } from '@/components/ui/data-table';
import { DateTime } from '@/components/ui/datetime';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { TableSkeleton } from '@/components/ui/skeleton';
import type { AuditLogView } from '@/lib/api/schemas';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import { parseListParams, plainParams, toApiQuery, type SearchParams } from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('audit.title') };
}

const SPEC = {
  filters: ['actorId', 'action', 'entityType', 'from', 'to'],
  sorts: ['createdAt'],
  defaultSort: 'createdAt',
  defaultOrder: 'desc',
  searchable: false,
} as const;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Date inputs give `YYYY-MM-DD`; the window is inclusive of both days (UTC). */
function toInstant(value: string | undefined, endOfDay: boolean): string | undefined {
  if (!value || !DATE_ONLY.test(value)) return undefined;
  return `${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`;
}

export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const session = await requirePermission(Permission.AUDIT_READ);
  const t = await getTranslator();
  const sp = await searchParams;
  return (
    <>
      <PageHeader
        title={t('audit.title')}
        description={
          session.user.role === 'MODERATOR' ? t('audit.moderatorScope') : t('audit.subtitle')
        }
      />
      <FilterBar
        filters={[
          {
            type: 'text',
            param: 'actorId',
            label: t('audit.filters.actor'),
            placeholder: t('audit.filters.actorPlaceholder'),
          },
          {
            type: 'text',
            param: 'action',
            label: t('audit.filters.action'),
            placeholder: t('audit.filters.actionPlaceholder'),
          },
          {
            type: 'text',
            param: 'entityType',
            label: t('audit.filters.entityType'),
            placeholder: t('audit.filters.entityTypePlaceholder'),
          },
          { type: 'date', param: 'from', label: t('audit.filters.from') },
          { type: 'date', param: 'to', label: t('audit.filters.to') },
        ]}
      />
      <Suspense
        key={JSON.stringify(plainParams(sp))}
        fallback={<TableSkeleton columns={5} label={t('common.loading')} />}
      >
        <AuditTable sp={sp} />
      </Suspense>
    </>
  );
}

async function AuditTable({ sp }: { sp: SearchParams }) {
  const t = await getTranslator();
  const params = parseListParams(sp, SPEC);
  const query = {
    ...toApiQuery(params),
    from: toInstant(params.filters.from, false),
    to: toInstant(params.filters.to, true),
  };
  const result = await load((api) => api.audit.list(query));
  if (!result.ok) return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  const { items, ...pagination } = result.data;

  const columns: Column<AuditLogView>[] = [
    {
      key: 'when',
      header: t('audit.columns.when'),
      sortKey: 'createdAt',
      cell: (e) => <DateTime value={e.createdAt} />,
    },
    {
      key: 'actor',
      header: t('audit.columns.actor'),
      hideBelow: 'sm',
      cell: (e) => (
        <div className="space-y-0.5">
          <span>{e.actor ? `@${e.actor.username}` : t('audit.details.system')}</span>
          {e.actorRole ? (
            <div>
              <StatusPill kind="role" value={e.actorRole} />
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: 'action',
      header: t('audit.columns.action'),
      cell: (e) => <code className="text-xs">{e.action}</code>,
    },
    {
      key: 'entity',
      header: t('audit.columns.entity'),
      hideBelow: 'md',
      cell: (e) =>
        e.entityType ? (
          <span className="block max-w-56 truncate" title={e.entityId ?? undefined}>
            {e.entityType}
            {e.entityId ? <span className="text-muted"> · {e.entityId}</span> : null}
          </span>
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      key: 'ip',
      header: t('audit.columns.ip'),
      hideBelow: 'lg',
      cell: (e) => e.ipAddress ?? <span className="text-muted">—</span>,
    },
  ];

  return (
    <DataTable
      caption={t('audit.title')}
      columns={columns}
      rows={items}
      rowKey={(e) => e.id}
      sort={{ sort: params.sort, order: params.order }}
      pagination={pagination}
      rowActions={(e) => <AuditDetails entry={e} />}
      actionsLabel={t('audit.columns.details')}
      empty={
        <EmptyState title={t('audit.empty.title')} description={t('audit.empty.description')} />
      }
    />
  );
}
