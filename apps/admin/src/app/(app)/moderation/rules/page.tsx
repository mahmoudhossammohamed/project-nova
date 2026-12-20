import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Permission } from '@nova/shared-contracts';
import {
  CreateRuleButton,
  RuleActiveSwitch,
  RuleRowActions,
} from '@/components/moderation/rule-actions';
import { Badge, StatusPill } from '@/components/ui/badge';
import { DataTable, type Column } from '@/components/ui/data-table';
import { DateTime } from '@/components/ui/datetime';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { TableSkeleton } from '@/components/ui/skeleton';
import { RULE_ACTIONS, RULE_TYPES } from '@/lib/api/enums';
import type { ModerationRuleView } from '@/lib/api/schemas';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import { parseListParams, plainParams, toApiQuery, type SearchParams } from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('rules.title') };
}

const SPEC = {
  filters: ['type', 'action', 'isActive'],
  sorts: ['name', 'severity', 'createdAt', 'updatedAt'],
  defaultSort: 'severity',
  defaultOrder: 'desc',
} as const;

export default async function RulesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requirePermission(Permission.MODERATION_RULES);
  const t = await getTranslator();
  const sp = await searchParams;
  const label = (kind: string, v: string) => t.dynamic(`enums.${kind}.${v}`, v);
  return (
    <>
      <PageHeader
        title={t('rules.title')}
        description={t('rules.subtitle')}
        actions={<CreateRuleButton />}
      />
      <FilterBar
        search={{ placeholder: t('common.searchPlaceholder'), label: t('common.search') }}
        filters={[
          {
            type: 'select',
            param: 'type',
            label: t('rules.columns.type'),
            options: RULE_TYPES.map((v) => ({ value: v, label: label('ruleType', v) })),
          },
          {
            type: 'select',
            param: 'action',
            label: t('rules.columns.action'),
            options: RULE_ACTIONS.map((v) => ({ value: v, label: label('ruleAction', v) })),
          },
          {
            type: 'select',
            param: 'isActive',
            label: t('rules.columns.active'),
            options: [
              { value: 'true', label: t('common.active') },
              { value: 'false', label: t('common.inactive') },
            ],
          },
        ]}
      />
      <Suspense
        key={JSON.stringify(plainParams(sp))}
        fallback={<TableSkeleton columns={7} label={t('common.loading')} />}
      >
        <RulesTable sp={sp} />
      </Suspense>
    </>
  );
}

async function RulesTable({ sp }: { sp: SearchParams }) {
  const t = await getTranslator();
  const params = parseListParams(sp, SPEC);
  const result = await load((api) => api.moderation.rules(toApiQuery(params)));
  if (!result.ok) return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  const { items, ...pagination } = result.data;

  const columns: Column<ModerationRuleView>[] = [
    {
      key: 'name',
      header: t('rules.columns.name'),
      sortKey: 'name',
      cell: (r) => <span className="font-medium">{r.name}</span>,
    },
    {
      key: 'type',
      header: t('rules.columns.type'),
      hideBelow: 'sm',
      cell: (r) => <StatusPill kind="ruleType" value={r.type} />,
    },
    {
      key: 'pattern',
      header: t('rules.columns.pattern'),
      hideBelow: 'md',
      cell: (r) => (
        <code className="block max-w-56 truncate text-xs" title={r.pattern}>
          {r.pattern}
        </code>
      ),
    },
    {
      key: 'appliesTo',
      header: t('rules.columns.appliesTo'),
      hideBelow: 'lg',
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          {r.appliesTo.map((a) => (
            <Badge key={a} tone="neutral">
              {t.dynamic(`enums.appliesTo.${a}`, a)}
            </Badge>
          ))}
        </span>
      ),
    },
    {
      key: 'action',
      header: t('rules.columns.action'),
      cell: (r) => <StatusPill kind="ruleAction" value={r.action} />,
    },
    {
      key: 'severity',
      header: t('rules.columns.severity'),
      sortKey: 'severity',
      align: 'end',
      hideBelow: 'sm',
      cell: (r) => r.severity,
    },
    {
      key: 'active',
      header: t('rules.columns.active'),
      cell: (r) => <RuleActiveSwitch rule={r} />,
    },
    {
      key: 'updated',
      header: t('rules.columns.updated'),
      sortKey: 'updatedAt',
      hideBelow: 'lg',
      cell: (r) => <DateTime value={r.updatedAt ?? r.createdAt} dateOnly />,
    },
  ];

  return (
    <DataTable
      caption={t('rules.title')}
      columns={columns}
      rows={items}
      rowKey={(r) => r.id}
      sort={{ sort: params.sort, order: params.order }}
      pagination={pagination}
      rowActions={(r) => <RuleRowActions rule={r} />}
      actionsLabel={t('common.actions')}
      empty={
        <EmptyState
          title={t('rules.empty.title')}
          description={t('rules.empty.description')}
          action={<CreateRuleButton />}
        />
      }
    />
  );
}
