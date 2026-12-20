import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Permission } from '@nova/shared-contracts';
import { HashtagActions } from '@/components/content/hashtag-actions';
import { Badge } from '@/components/ui/badge';
import { DataTable, type Column } from '@/components/ui/data-table';
import { DateTime } from '@/components/ui/datetime';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { TableSkeleton } from '@/components/ui/skeleton';
import type { AdminHashtag } from '@/lib/api/schemas';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import { formatNumber } from '@/lib/format';
import { parseListParams, plainParams, toApiQuery, type SearchParams } from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('hashtags.title') };
}

const SPEC = {
  filters: ['isBlocked'],
  sorts: ['videosCount', 'createdAt', 'tag'],
  defaultSort: 'videosCount',
  defaultOrder: 'desc',
} as const;

export default async function HashtagsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requirePermission(Permission.CONTENT_READ);
  const t = await getTranslator();
  const sp = await searchParams;
  return (
    <>
      <PageHeader title={t('hashtags.title')} description={t('hashtags.subtitle')} />
      <FilterBar
        search={{ placeholder: t('hashtags.searchPlaceholder'), label: t('common.search') }}
        filters={[
          {
            type: 'select',
            param: 'isBlocked',
            label: t('hashtags.filters.blocked'),
            options: [
              { value: 'true', label: t('hashtags.filters.blockedOnly') },
              { value: 'false', label: t('hashtags.filters.allowedOnly') },
            ],
          },
        ]}
      />
      <Suspense
        key={JSON.stringify(plainParams(sp))}
        fallback={<TableSkeleton columns={4} label={t('common.loading')} />}
      >
        <HashtagsTable sp={sp} />
      </Suspense>
    </>
  );
}

async function HashtagsTable({ sp }: { sp: SearchParams }) {
  const t = await getTranslator();
  const params = parseListParams(sp, SPEC);
  const result = await load((api) => api.hashtags.list(toApiQuery(params)));
  if (!result.ok) return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  const { items, ...pagination } = result.data;

  const columns: Column<AdminHashtag>[] = [
    {
      key: 'tag',
      header: t('hashtags.columns.tag'),
      sortKey: 'tag',
      cell: (h) => <span className="font-medium">#{h.tag}</span>,
    },
    {
      key: 'videos',
      header: t('hashtags.columns.videos'),
      sortKey: 'videosCount',
      align: 'end',
      cell: (h) => formatNumber(h.videosCount, t.locale),
    },
    {
      key: 'status',
      header: t('hashtags.columns.status'),
      cell: (h) => (
        <Badge tone={h.isBlocked ? 'danger' : 'success'}>
          {h.isBlocked ? t('common.blocked') : t('common.active')}
        </Badge>
      ),
    },
    {
      key: 'created',
      header: t('hashtags.columns.created'),
      sortKey: 'createdAt',
      hideBelow: 'sm',
      cell: (h) => <DateTime value={h.createdAt} dateOnly />,
    },
  ];

  return (
    <DataTable
      caption={t('hashtags.title')}
      columns={columns}
      rows={items}
      rowKey={(h) => h.id}
      sort={{ sort: params.sort, order: params.order }}
      pagination={pagination}
      rowActions={(h) => <HashtagActions id={h.id} tag={h.tag} blocked={h.isBlocked} />}
      actionsLabel={t('common.actions')}
      empty={
        <EmptyState
          title={t('hashtags.empty.title')}
          description={t('hashtags.empty.description')}
        />
      }
    />
  );
}
