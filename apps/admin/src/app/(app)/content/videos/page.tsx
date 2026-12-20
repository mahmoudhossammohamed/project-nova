import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { hasPermission, Permission } from '@nova/shared-contracts';
import { StatusPill } from '@/components/ui/badge';
import { DataTable, type Column } from '@/components/ui/data-table';
import { DateTime } from '@/components/ui/datetime';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FilterBar, type FilterDef } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { TableSkeleton } from '@/components/ui/skeleton';
import { MODERATION_STATUSES, PROCESSING_STATUSES } from '@/lib/api/enums';
import type { AdminVideo } from '@/lib/api/schemas';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import { formatNumber, truncate } from '@/lib/format';
import { parseListParams, plainParams, toApiQuery, type SearchParams } from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('videos.title') };
}

const SPEC = {
  filters: ['moderationStatus', 'processingStatus', 'categoryId', 'authorId'],
  sorts: ['createdAt', 'views', 'likes', 'comments'],
  defaultSort: 'createdAt',
  defaultOrder: 'desc',
} as const;

export default async function VideosPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const session = await requirePermission(Permission.CONTENT_READ);
  const t = await getTranslator();
  const sp = await searchParams;
  const label = (kind: string, v: string) => t.dynamic(`enums.${kind}.${v}`, v);

  const filters: FilterDef[] = [
    {
      type: 'select',
      param: 'moderationStatus',
      label: t('videos.filters.moderationStatus'),
      options: MODERATION_STATUSES.map((v) => ({ value: v, label: label('moderationStatus', v) })),
    },
    {
      type: 'select',
      param: 'processingStatus',
      label: t('videos.filters.processingStatus'),
      options: PROCESSING_STATUSES.map((v) => ({ value: v, label: label('processing', v) })),
    },
  ];
  // Listing categories needs `categories:manage`; moderators filter by author instead.
  if (hasPermission(session.user.role, Permission.CATEGORIES_MANAGE)) {
    const categories = await load((api) =>
      api.categories.list({ page: 1, pageSize: 100, sort: 'sortOrder', order: 'asc' }),
    );
    if (categories.ok) {
      filters.push({
        type: 'select',
        param: 'categoryId',
        label: t('videos.filters.category'),
        options: categories.data.items.map((c) => ({ value: c.id, label: c.name })),
      });
    }
  }
  filters.push({
    type: 'text',
    param: 'authorId',
    label: t('videos.filters.author'),
    placeholder: t('videos.filters.authorPlaceholder'),
  });

  return (
    <>
      <PageHeader title={t('videos.title')} description={t('videos.subtitle')} />
      <FilterBar
        search={{ placeholder: t('videos.searchPlaceholder'), label: t('common.search') }}
        filters={filters}
      />
      <Suspense
        key={JSON.stringify(plainParams(sp))}
        fallback={<TableSkeleton columns={7} label={t('common.loading')} />}
      >
        <VideosTable sp={sp} />
      </Suspense>
    </>
  );
}

async function VideosTable({ sp }: { sp: SearchParams }) {
  const t = await getTranslator();
  const params = parseListParams(sp, SPEC);
  const result = await load((api) => api.videos.list(toApiQuery(params)));
  if (!result.ok) return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  const { items, ...pagination } = result.data;

  const columns: Column<AdminVideo>[] = [
    {
      key: 'video',
      header: t('videos.columns.video'),
      cell: (v) => (
        <span className="flex min-w-0 items-center gap-3">
          <span className="relative block h-14 w-10 shrink-0 overflow-hidden rounded bg-subtle">
            {v.playback.thumbnailUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL, no optimisation
              <img
                src={v.playback.thumbnailUrl}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                className="size-full object-cover"
              />
            ) : null}
          </span>
          <span className="max-w-xs min-w-0 truncate text-fg">
            {v.caption ? (
              truncate(v.caption, 80)
            ) : (
              <span className="text-muted">{t('videos.noCaption')}</span>
            )}
          </span>
        </span>
      ),
    },
    {
      key: 'author',
      header: t('videos.columns.author'),
      hideBelow: 'md',
      cell: (v) => (
        <Link
          href={`/users/${encodeURIComponent(v.author.id)}`}
          className="text-muted hover:text-fg hover:underline"
        >
          @{v.author.username}
        </Link>
      ),
    },
    {
      key: 'category',
      header: t('videos.columns.category'),
      hideBelow: 'lg',
      cell: (v) => v.category?.name ?? <span className="text-muted">—</span>,
    },
    {
      key: 'processing',
      header: t('videos.columns.processing'),
      cell: (v) => <StatusPill kind="processing" value={v.processingStatus} />,
    },
    {
      key: 'moderation',
      header: t('videos.columns.moderation'),
      cell: (v) => <StatusPill kind="moderationStatus" value={v.moderationStatus} />,
    },
    {
      key: 'views',
      header: t('videos.columns.views'),
      sortKey: 'views',
      align: 'end',
      hideBelow: 'lg',
      cell: (v) => formatNumber(v.stats.views, t.locale),
    },
    {
      key: 'likes',
      header: t('videos.columns.likes'),
      sortKey: 'likes',
      align: 'end',
      hideBelow: 'lg',
      cell: (v) => formatNumber(v.stats.likes, t.locale),
    },
    {
      key: 'created',
      header: t('videos.columns.created'),
      sortKey: 'createdAt',
      hideBelow: 'sm',
      cell: (v) => <DateTime value={v.createdAt} dateOnly />,
    },
  ];

  return (
    <DataTable
      caption={t('videos.title')}
      columns={columns}
      rows={items}
      rowKey={(v) => v.id}
      rowHref={(v) => `/content/videos/${encodeURIComponent(v.id)}`}
      sort={{ sort: params.sort, order: params.order }}
      pagination={pagination}
      empty={
        <EmptyState title={t('videos.empty.title')} description={t('videos.empty.description')} />
      }
    />
  );
}
