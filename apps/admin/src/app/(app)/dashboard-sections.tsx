import Link from 'next/link';
import { hasPermission, Permission } from '@nova/shared-contracts';
import { BarChartCard } from '@/components/charts/bar-chart-card';
import { LineChartCard } from '@/components/charts/line-chart-card';
import { Badge } from '@/components/ui/badge';
import { priorityTone } from '@/components/ui/tones';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DateTime } from '@/components/ui/datetime';
import { ErrorState } from '@/components/ui/error-state';
import { StatCard } from '@/components/ui/stat-card';
import { getSession } from '@/lib/auth/guards';
import { load } from '@/lib/api/server';
import type { DateRange } from '@/lib/date-range';
import { formatBytes, formatCompact, formatNumber, truncate } from '@/lib/format';
import { getTranslator } from '@/i18n/server';

export async function OverviewStats() {
  const [t, result] = await Promise.all([getTranslator(), load((api) => api.dashboard.overview())]);
  if (!result.ok) return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  const d = result.data;
  const n = (v: number) => formatNumber(v, t.locale);
  const attention = (v: number) =>
    v > 0 ? t('dashboard.hints.needsAttention') : t('dashboard.hints.allClear');

  const group = (title: string, children: React.ReactNode) => (
    <section aria-label={title} className="mt-6 first:mt-0">
      <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted uppercase">{title}</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</div>
    </section>
  );

  return (
    <>
      {group(
        t('dashboard.usersSection'),
        <>
          <StatCard label={t('dashboard.stats.totalUsers')} value={n(d.totalUsers)} tone="brand" />
          <StatCard label={t('dashboard.stats.active1d')} value={n(d.activeUsers.d1)} />
          <StatCard label={t('dashboard.stats.active7d')} value={n(d.activeUsers.d7)} />
          <StatCard label={t('dashboard.stats.active30d')} value={n(d.activeUsers.d30)} />
          <StatCard label={t('dashboard.stats.newToday')} value={n(d.newUsers.today)} />
          <StatCard label={t('dashboard.stats.new7d')} value={n(d.newUsers.d7)} />
          <StatCard label={t('dashboard.stats.new30d')} value={n(d.newUsers.d30)} />
        </>,
      )}
      {group(
        t('dashboard.contentSection'),
        <>
          <StatCard
            label={t('dashboard.stats.totalVideos')}
            value={n(d.totalVideos)}
            hint={t('dashboard.hints.readyOf', {
              ready: n(d.readyVideos),
              total: n(d.totalVideos),
            })}
          />
          <StatCard
            label={t('dashboard.stats.totalViews')}
            value={formatCompact(d.totalViews, t.locale)}
            hint={n(d.totalViews)}
          />
          <StatCard
            label={t('dashboard.stats.totalLikes')}
            value={formatCompact(d.totalLikes, t.locale)}
            hint={n(d.totalLikes)}
          />
          <StatCard
            label={t('dashboard.stats.totalComments')}
            value={formatCompact(d.totalComments, t.locale)}
            hint={n(d.totalComments)}
          />
        </>,
      )}
      {group(
        t('dashboard.safetySection'),
        <>
          <StatCard
            label={t('dashboard.stats.openReports')}
            value={n(d.openReports)}
            tone={d.openReports > 0 ? 'warning' : 'success'}
            hint={attention(d.openReports)}
          />
          <StatCard
            label={t('dashboard.stats.openCases')}
            value={n(d.openCases)}
            tone={d.openCases > 0 ? 'warning' : 'success'}
            hint={attention(d.openCases)}
          />
          <StatCard
            label={t('dashboard.stats.pendingReview')}
            value={n(d.pendingReview)}
            tone={d.pendingReview > 0 ? 'warning' : 'success'}
            hint={attention(d.pendingReview)}
          />
          <StatCard
            label={t('dashboard.stats.processingFailures')}
            value={n(d.processingFailures)}
            tone={d.processingFailures > 0 ? 'danger' : 'success'}
            hint={attention(d.processingFailures)}
          />
          <StatCard
            label={t('dashboard.stats.storage')}
            value={formatBytes(d.storageBytes, t.locale)}
          />
        </>,
      )}
    </>
  );
}

export async function EngagementCharts({ range }: { range: DateRange }) {
  const [t, growth, content] = await Promise.all([
    getTranslator(),
    load((api) =>
      api.analytics.growth({ from: range.from, to: range.to, interval: range.interval }),
    ),
    load((api) => api.analytics.content({ from: range.from, to: range.to })),
  ]);
  const interval =
    range.interval === 'week'
      ? t('dashboard.charts.intervalWeek')
      : t('dashboard.charts.intervalDay');

  return (
    <>
      {growth.ok ? (
        <LineChartCard
          title={t('dashboard.charts.userGrowth')}
          description={t('dashboard.charts.userGrowthDescription', { interval })}
          xKey="date"
          xLabel={t('common.date')}
          data={growth.data.map((p) => ({ ...p }))}
          series={[
            { key: 'newUsers', label: t('dashboard.charts.newUsers') },
            { key: 'activeUsers', label: t('dashboard.charts.activeUsers') },
          ]}
        />
      ) : (
        <ErrorState error={growth.error} title={t('dashboard.charts.userGrowth')} />
      )}
      {content.ok ? (
        <BarChartCard
          title={t('dashboard.charts.contentEngagement')}
          description={t('dashboard.charts.contentEngagementDescription')}
          xKey="date"
          xLabel={t('common.date')}
          data={content.data.series.map((p) => ({ ...p }))}
          series={[
            { key: 'views', label: t('dashboard.charts.views') },
            { key: 'likes', label: t('dashboard.charts.likes') },
            { key: 'comments', label: t('dashboard.charts.comments') },
          ]}
        />
      ) : (
        <ErrorState error={content.error} title={t('dashboard.charts.contentEngagement')} />
      )}
    </>
  );
}

export async function AttentionSection() {
  const [t, session, moderation, processing] = await Promise.all([
    getTranslator(),
    getSession(),
    load((api) => api.analytics.moderation()),
    load((api) => api.analytics.processing()),
  ]);
  const canReview = session
    ? hasPermission(session.user.role, Permission.MODERATION_REVIEW)
    : false;

  return (
    <section aria-label={t('dashboard.attention.title')} className="mt-8">
      <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted uppercase">
        {t('dashboard.attention.title')}
      </h2>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader
            title={t('dashboard.attention.casesByPriority')}
            actions={
              canReview ? (
                <Link
                  href="/moderation/cases?status=OPEN&sort=priority&order=desc"
                  className="text-sm text-brand hover:underline"
                >
                  {t('dashboard.attention.viewCases')}
                </Link>
              ) : undefined
            }
          />
          <CardBody>
            {!moderation.ok ? (
              <ErrorState error={moderation.error} className="border-0 py-6" />
            ) : moderation.data.openCasesByPriority.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">
                {t('dashboard.attention.noOpenCases')}
              </p>
            ) : (
              <BarCases rows={moderation.data.openCasesByPriority} t={t} />
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title={t('dashboard.attention.recentFailures')}
            actions={
              <Link href="/analytics#processing" className="text-sm text-brand hover:underline">
                {t('dashboard.attention.viewFailures')}
              </Link>
            }
          />
          <CardBody>
            {!processing.ok ? (
              <ErrorState error={processing.error} className="border-0 py-6" />
            ) : processing.data.recentFailures.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">
                {t('dashboard.attention.noFailures')}
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {processing.data.recentFailures.slice(0, 5).map((f) => (
                  <li key={f.videoId} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <Link
                        href={`/content/videos/${encodeURIComponent(f.videoId)}`}
                        className="block truncate font-medium hover:underline"
                      >
                        {truncate(f.caption || f.videoId, 70)}
                      </Link>
                      {f.error ? (
                        <p className="truncate text-xs text-bad">{truncate(f.error, 120)}</p>
                      ) : null}
                      {f.author ? (
                        <div className="mt-1 text-xs text-muted">@{f.author.username}</div>
                      ) : null}
                    </div>
                    <span className="shrink-0 text-xs text-muted">
                      <DateTime value={f.failedAt} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </section>
  );
}

function BarCases({
  rows,
  t,
}: {
  rows: Array<{ priority: number; count: number }>;
  t: Awaited<ReturnType<typeof getTranslator>>;
}) {
  const sorted = [...rows].sort((a, b) => b.priority - a.priority);
  const max = Math.max(...sorted.map((r) => r.count), 1);
  return (
    <ul className="space-y-3">
      {sorted.map((row) => (
        <li key={row.priority}>
          <div className="mb-1 flex items-center justify-between text-sm">
            <Badge tone={priorityTone(row.priority)}>
              {t('dashboard.attention.priority', { n: row.priority })}
            </Badge>
            <span className="font-medium tabular-nums">{formatNumber(row.count, t.locale)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-subtle" role="presentation">
            <div
              className="h-full rounded-full bg-brand"
              style={{ width: `${Math.max(4, (row.count / max) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
