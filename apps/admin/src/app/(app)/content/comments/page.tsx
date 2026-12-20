import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { Permission } from '@nova/shared-contracts';
import { CommentActions } from '@/components/content/comment-actions';
import { StatusPill } from '@/components/ui/badge';
import { DataTable, type Column } from '@/components/ui/data-table';
import { DateTime } from '@/components/ui/datetime';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { PageHeader } from '@/components/ui/page-header';
import { TableSkeleton } from '@/components/ui/skeleton';
import { MODERATION_STATUSES } from '@/lib/api/enums';
import type { AdminComment } from '@/lib/api/schemas';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import { formatNumber, truncate } from '@/lib/format';
import { parseListParams, plainParams, toApiQuery, type SearchParams } from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('comments.title') };
}

const SPEC = {
  filters: ['moderationStatus'],
  sorts: ['createdAt', 'likesCount'],
  defaultSort: 'createdAt',
  defaultOrder: 'desc',
} as const;

export default async function CommentsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requirePermission(Permission.CONTENT_READ);
  const t = await getTranslator();
  const sp = await searchParams;
  return (
    <>
      <PageHeader title={t('comments.title')} description={t('comments.subtitle')} />
      <FilterBar
        search={{ placeholder: t('comments.searchPlaceholder'), label: t('common.search') }}
        filters={[
          {
            type: 'select',
            param: 'moderationStatus',
            label: t('comments.filters.moderationStatus'),
            options: MODERATION_STATUSES.map((v) => ({
              value: v,
              label: t.dynamic(`enums.moderationStatus.${v}`, v),
            })),
          },
        ]}
      />
      <Suspense
        key={JSON.stringify(plainParams(sp))}
        fallback={<TableSkeleton columns={6} label={t('common.loading')} />}
      >
        <CommentsTable sp={sp} />
      </Suspense>
    </>
  );
}

async function CommentsTable({ sp }: { sp: SearchParams }) {
  const t = await getTranslator();
  const params = parseListParams(sp, SPEC);
  const result = await load((api) => api.comments.list(toApiQuery(params)));
  if (!result.ok) return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  const { items, ...pagination } = result.data;

  const columns: Column<AdminComment>[] = [
    {
      key: 'comment',
      header: t('comments.columns.comment'),
      cell: (c) => (
        <div className="max-w-md min-w-0">
          {c.parentId ? (
            <span className="me-2 text-xs text-muted">{t('comments.reply')}</span>
          ) : null}
          <span className="break-words">{truncate(c.body, 200)}</span>
        </div>
      ),
    },
    {
      key: 'author',
      header: t('comments.columns.author'),
      hideBelow: 'md',
      cell: (c) => (
        <Link
          href={`/users/${encodeURIComponent(c.author.id)}`}
          className="text-muted hover:text-fg hover:underline"
        >
          @{c.author.username}
        </Link>
      ),
    },
    {
      key: 'video',
      header: t('comments.columns.video'),
      hideBelow: 'lg',
      cell: (c) => (
        <Link
          href={`/content/videos/${encodeURIComponent(c.videoId)}`}
          className="text-brand hover:underline"
        >
          {c.videoCaption ? truncate(c.videoCaption, 40) : c.videoId.slice(0, 8)}
        </Link>
      ),
    },
    {
      key: 'likes',
      header: t('comments.columns.likes'),
      sortKey: 'likesCount',
      align: 'end',
      hideBelow: 'lg',
      cell: (c) => formatNumber(c.likesCount, t.locale),
    },
    {
      key: 'status',
      header: t('comments.columns.status'),
      cell: (c) => (
        <StatusPill kind="moderationStatus" value={c.deletedAt ? 'REMOVED' : c.moderationStatus} />
      ),
    },
    {
      key: 'posted',
      header: t('comments.columns.posted'),
      sortKey: 'createdAt',
      hideBelow: 'sm',
      cell: (c) => <DateTime value={c.createdAt} />,
    },
  ];

  return (
    <DataTable
      caption={t('comments.title')}
      columns={columns}
      rows={items}
      rowKey={(c) => c.id}
      sort={{ sort: params.sort, order: params.order }}
      pagination={pagination}
      rowActions={(c) => (
        <CommentActions
          id={c.id}
          removed={Boolean(c.deletedAt) || c.moderationStatus === 'REMOVED'}
        />
      )}
      actionsLabel={t('common.actions')}
      empty={
        <EmptyState
          title={t('comments.empty.title')}
          description={t('comments.empty.description')}
        />
      }
    />
  );
}
