import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Permission } from '@nova/shared-contracts';
import { CategoryRowActions, CreateCategoryButton } from '@/components/content/category-actions';
import { Badge } from '@/components/ui/badge';
import { DataTable, type Column } from '@/components/ui/data-table';
import { DateTime } from '@/components/ui/datetime';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { TableSkeleton } from '@/components/ui/skeleton';
import type { AdminCategory } from '@/lib/api/schemas';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import { formatNumber } from '@/lib/format';
import { parseListParams, plainParams, toApiQuery, type SearchParams } from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('categories.title') };
}

const SPEC = {
  sorts: ['sortOrder', 'name', 'videosCount', 'updatedAt'],
  defaultSort: 'sortOrder',
  defaultOrder: 'asc',
  defaultPageSize: 50,
} as const;

export default async function CategoriesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requirePermission(Permission.CATEGORIES_MANAGE);
  const t = await getTranslator();
  const sp = await searchParams;
  return (
    <>
      <PageHeader
        title={t('categories.title')}
        description={t('categories.subtitle')}
        actions={<CreateCategoryButton />}
      />
      <FilterBar
        search={{ placeholder: t('common.searchPlaceholder'), label: t('common.search') }}
      />
      <Suspense
        key={JSON.stringify(plainParams(sp))}
        fallback={<TableSkeleton columns={6} label={t('common.loading')} />}
      >
        <CategoriesTable sp={sp} />
      </Suspense>
    </>
  );
}

async function CategoriesTable({ sp }: { sp: SearchParams }) {
  const t = await getTranslator();
  const params = parseListParams(sp, SPEC);
  const result = await load((api) => api.categories.list(toApiQuery(params)));
  if (!result.ok) return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  const { items, ...pagination } = result.data;

  const columns: Column<AdminCategory>[] = [
    {
      key: 'name',
      header: t('categories.columns.name'),
      sortKey: 'name',
      cell: (c) => (
        <div className="min-w-0">
          <p className="font-medium">{c.name}</p>
          {Object.keys(c.translations).length > 0 ? (
            <p className="text-xs text-muted">{Object.keys(c.translations).join(', ')}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: 'slug',
      header: t('categories.columns.slug'),
      hideBelow: 'md',
      cell: (c) => <code className="text-xs">{c.slug}</code>,
    },
    {
      key: 'icon',
      header: t('categories.columns.icon'),
      hideBelow: 'lg',
      cell: (c) => c.iconKey ?? <span className="text-muted">—</span>,
    },
    {
      key: 'order',
      header: t('categories.columns.sortOrder'),
      sortKey: 'sortOrder',
      align: 'end',
      cell: (c) => formatNumber(c.sortOrder, t.locale),
    },
    {
      key: 'videos',
      header: t('categories.columns.videos'),
      sortKey: 'videosCount',
      align: 'end',
      hideBelow: 'sm',
      cell: (c) => formatNumber(c.videosCount, t.locale),
    },
    {
      key: 'active',
      header: t('categories.columns.active'),
      cell: (c) => (
        <Badge tone={c.isActive ? 'success' : 'neutral'}>
          {c.isActive ? t('common.active') : t('common.inactive')}
        </Badge>
      ),
    },
    {
      key: 'updated',
      header: t('categories.columns.updated'),
      hideBelow: 'lg',
      cell: (c) => <DateTime value={c.updatedAt ?? c.createdAt} dateOnly />,
    },
  ];

  return (
    <DataTable
      caption={t('categories.title')}
      columns={columns}
      rows={items}
      rowKey={(c) => c.id}
      sort={{ sort: params.sort, order: params.order }}
      pagination={pagination}
      rowActions={(c) => <CategoryRowActions category={c} />}
      actionsLabel={t('common.actions')}
      empty={
        <EmptyState
          title={t('categories.empty.title')}
          description={t('categories.empty.description')}
          action={<CreateCategoryButton />}
        />
      }
    />
  );
}
