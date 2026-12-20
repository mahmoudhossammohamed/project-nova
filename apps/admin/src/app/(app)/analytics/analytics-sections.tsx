import Link from 'next/link';
import { BarChartCard } from '@/components/charts/bar-chart-card';
import { RetentionHeatTable } from '@/components/charts/heat-table';
import { LineChartCard } from '@/components/charts/line-chart-card';
import { Badge } from '@/components/ui/badge';
import { priorityTone } from '@/components/ui/tones';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DateTime } from '@/components/ui/datetime';
import { ErrorState } from '@/components/ui/error-state';
import { StatCard } from '@/components/ui/stat-card';
import { load } from '@/lib/api/server';
import type { DateRange } from '@/lib/date-range';
import {
  formatBytes,
  formatHours,
  formatNumber,
  formatPercent,
  formatSeconds,
  truncate,
} from '@/lib/format';
import { getTranslator } from '@/i18n/server';

const th = 'px-3 py-2 text-start text-xs font-semibold text-muted';
const thNum = 'px-3 py-2 text-end text-xs font-semibold text-muted';
const td = 'px-3 py-2';
const tdNum = 'px-3 py-2 text-end tabular-nums';

function SimpleTable({
  caption,
  head,
  children,
}: {
  caption: string;
  head: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-96 text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line">{head}</tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}

export async function GrowthSection({ range }: { range: DateRange }) {
  const [t, result] = await Promise.all([
    getTranslator(),
    load((api) =>
      api.analytics.growth({ from: range.from, to: range.to, interval: range.interval }),
    ),
  ]);
  if (!result.ok) return <ErrorState error={result.error} title={t('analytics.growth.title')} />;
  const interval =
    range.interval === 'week'
      ? t('dashboard.charts.intervalWeek')
      : t('dashboard.charts.intervalDay');
  const data = result.data.map((p) => ({ ...p }));
  return (
    <section aria-labelledby="growth-heading" className="space-y-4">
      <div>
        <h2 id="growth-heading" className="text-lg font-semibold">
          {t('analytics.growth.title')}
        </h2>
        <p className="text-sm text-muted">{t('analytics.growth.description', { interval })}</p>
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <LineChartCard
          title={t('dashboard.charts.userGrowth')}
          xKey="date"
          xLabel={t('common.date')}
          data={data}
          series={[
            { key: 'newUsers', label: t('dashboard.charts.newUsers') },
            { key: 'activeUsers', label: t('dashboard.charts.activeUsers') },
          ]}
        />
        <LineChartCard
          title={t('dashboard.charts.contentEngagement')}
          xKey="date"
          xLabel={t('common.date')}
          data={data}
          series={[
            { key: 'newVideos', label: t('dashboard.charts.newVideos') },
            { key: 'views', label: t('dashboard.charts.views') },
          ]}
        />
      </div>
    </section>
  );
}

export async function ContentSection({ range }: { range: DateRange }) {
  const [t, result] = await Promise.all([
    getTranslator(),
    load((api) => api.analytics.content({ from: range.from, to: range.to })),
  ]);
  if (!result.ok) return <ErrorState error={result.error} title={t('analytics.content.title')} />;
  const { series, topVideos, topCategories } = result.data;
  const n = (v: number) => formatNumber(v, t.locale);
  return (
    <section aria-labelledby="content-heading" className="space-y-4">
      <h2 id="content-heading" className="text-lg font-semibold">
        {t('analytics.content.title')}
      </h2>
      <BarChartCard
        title={t('analytics.content.engagement')}
        xKey="date"
        xLabel={t('common.date')}
        data={series.map((p) => ({ ...p }))}
        series={[
          { key: 'views', label: t('dashboard.charts.views') },
          { key: 'likes', label: t('dashboard.charts.likes') },
          { key: 'comments', label: t('dashboard.charts.comments') },
          { key: 'shares', label: t('analytics.content.columns.shares') },
        ]}
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card aria-labelledby="top-videos">
          <CardHeader id="top-videos" title={t('analytics.content.topVideos')} />
          <CardBody>
            {topVideos.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">
                {t('analytics.content.topVideosEmpty')}
              </p>
            ) : (
              <SimpleTable
                caption={t('analytics.content.topVideos')}
                head={
                  <>
                    <th scope="col" className={th}>
                      {t('analytics.content.columns.video')}
                    </th>
                    <th scope="col" className={thNum}>
                      {t('analytics.content.columns.views')}
                    </th>
                    <th scope="col" className={thNum}>
                      {t('analytics.content.columns.likes')}
                    </th>
                    <th scope="col" className={thNum}>
                      {t('analytics.content.columns.comments')}
                    </th>
                  </>
                }
              >
                {topVideos.map((v) => (
                  <tr key={v.id}>
                    <td className={td}>
                      <Link
                        href={`/content/videos/${encodeURIComponent(v.id)}`}
                        className="block max-w-64 truncate font-medium hover:underline"
                      >
                        {truncate(v.caption || v.id, 60)}
                      </Link>
                      {v.author ? (
                        <span className="text-xs text-muted">@{v.author.username}</span>
                      ) : null}
                    </td>
                    <td className={tdNum}>{n(v.views)}</td>
                    <td className={tdNum}>{n(v.likes)}</td>
                    <td className={tdNum}>{n(v.comments)}</td>
                  </tr>
                ))}
              </SimpleTable>
            )}
          </CardBody>
        </Card>
        <div className="space-y-6">
          {topCategories.length === 0 ? (
            <Card aria-labelledby="top-categories">
              <CardHeader id="top-categories" title={t('analytics.content.topCategories')} />
              <CardBody>
                <p className="py-6 text-center text-sm text-muted">
                  {t('analytics.content.topCategoriesEmpty')}
                </p>
              </CardBody>
            </Card>
          ) : (
            <BarChartCard
              title={t('analytics.content.topCategories')}
              layout="horizontal"
              xKey="name"
              xLabel={t('analytics.content.columns.category')}
              data={topCategories.map((c) => ({
                name: c.name,
                views: c.views,
                likes: c.likes,
                videos: c.videos,
              }))}
              series={[
                { key: 'views', label: t('analytics.content.columns.views') },
                { key: 'likes', label: t('analytics.content.columns.likes') },
                { key: 'videos', label: t('analytics.content.columns.videos') },
              ]}
              height={Math.max(220, topCategories.length * 56)}
            />
          )}
        </div>
      </div>
    </section>
  );
}

export async function RetentionSection() {
  const [t, result] = await Promise.all([
    getTranslator(),
    load((api) => api.analytics.retention()),
  ]);
  if (!result.ok) return <ErrorState error={result.error} title={t('analytics.retention.title')} />;
  return (
    <Card aria-labelledby="retention-heading">
      <CardHeader
        id="retention-heading"
        title={t('analytics.retention.title')}
        description={t('analytics.retention.description')}
      />
      <CardBody>
        <RetentionHeatTable
          cohorts={result.data.cohorts}
          caption={t('analytics.retention.caption')}
        />
      </CardBody>
    </Card>
  );
}

export async function ModerationSection({ range }: { range: DateRange }) {
  const [t, result] = await Promise.all([
    getTranslator(),
    load((api) => api.analytics.moderation({ from: range.from, to: range.to })),
  ]);
  if (!result.ok)
    return <ErrorState error={result.error} title={t('analytics.moderation.title')} />;
  const m = result.data;
  const label = (kind: string, v: string) => t.dynamic(`enums.${kind}.${v}`, v);
  const hasAny = m.casesByStatus.length + m.reportsByReason.length + m.resolutions.length > 0;

  return (
    <section aria-labelledby="moderation-heading" className="space-y-4">
      <h2 id="moderation-heading" className="text-lg font-semibold">
        {t('analytics.moderation.title')}
      </h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label={t('analytics.moderation.openReports')}
          value={formatNumber(m.openReports, t.locale)}
          tone={m.openReports > 0 ? 'warning' : 'success'}
        />
        <StatCard
          label={t('analytics.moderation.pendingAppeals')}
          value={formatNumber(m.pendingAppeals, t.locale)}
          tone={m.pendingAppeals > 0 ? 'warning' : 'success'}
        />
        <StatCard
          label={t('analytics.moderation.averageResolution')}
          value={formatHours(m.averageResolutionHours)}
        />
      </div>
      {!hasAny && m.openCasesByPriority.length === 0 ? (
        <p className="text-sm text-muted">{t('analytics.moderation.empty')}</p>
      ) : (
        <div className="grid gap-6 xl:grid-cols-2">
          <BarChartCard
            title={t('analytics.moderation.casesByStatus')}
            xKey="status"
            xLabel={t('common.status')}
            data={m.casesByStatus.map((r) => ({
              status: label('caseStatus', r.status),
              count: r.count,
            }))}
            series={[{ key: 'count', label: t('common.count') }]}
            height={240}
          />
          <BarChartCard
            title={t('analytics.moderation.reportsByReason')}
            layout="horizontal"
            xKey="reason"
            xLabel={t('common.reason')}
            data={m.reportsByReason.map((r) => ({
              reason: label('reportReason', r.reason),
              count: r.count,
            }))}
            series={[{ key: 'count', label: t('common.count') }]}
            height={Math.max(240, m.reportsByReason.length * 36)}
          />
          <BarChartCard
            title={t('analytics.moderation.resolutions')}
            xKey="resolution"
            xLabel={t('cases.detail.resolution')}
            data={m.resolutions.map((r) => ({
              resolution: label('resolution', r.resolution),
              count: r.count,
            }))}
            series={[{ key: 'count', label: t('common.count') }]}
            height={240}
          />
          <Card aria-labelledby="open-by-priority">
            <CardHeader id="open-by-priority" title={t('analytics.moderation.openByPriority')} />
            <CardBody>
              {m.openCasesByPriority.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted">
                  {t('analytics.moderation.empty')}
                </p>
              ) : (
                <ul className="space-y-2">
                  {[...m.openCasesByPriority]
                    .sort((a, b) => b.priority - a.priority)
                    .map((row) => (
                      <li key={row.priority} className="flex items-center justify-between text-sm">
                        <Badge tone={priorityTone(row.priority)}>
                          {t('dashboard.attention.priority', { n: row.priority })}
                        </Badge>
                        <span className="font-medium tabular-nums">
                          {formatNumber(row.count, t.locale)}
                        </span>
                      </li>
                    ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>
      )}
    </section>
  );
}

export async function StorageSection() {
  const [t, result] = await Promise.all([getTranslator(), load((api) => api.analytics.storage())]);
  if (!result.ok) return <ErrorState error={result.error} title={t('analytics.storage.title')} />;
  const { totalBytes, byPurpose } = result.data;
  const rows = [...byPurpose].sort((a, b) => b.bytes - a.bytes);
  const MB = 1024 * 1024;

  return (
    <section aria-labelledby="storage-heading" className="space-y-4">
      <h2 id="storage-heading" className="text-lg font-semibold">
        {t('analytics.storage.title')}
      </h2>
      <div className="grid gap-6 xl:grid-cols-3">
        <StatCard
          label={t('analytics.storage.total')}
          value={formatBytes(totalBytes, t.locale)}
          tone="brand"
        />
        <div className="xl:col-span-2">
          {rows.length === 0 ? (
            <Card>
              <CardBody>
                <p className="py-6 text-center text-sm text-muted">
                  {t('analytics.storage.empty')}
                </p>
              </CardBody>
            </Card>
          ) : (
            <BarChartCard
              title={t('analytics.storage.byPurpose')}
              layout="horizontal"
              xKey="purpose"
              xLabel={t('analytics.storage.columns.purpose')}
              data={rows.map((r) => ({
                purpose: t.dynamic(`enums.purpose.${r.purpose}`, r.purpose),
                sizeMb: Math.round((r.bytes / MB) * 100) / 100,
              }))}
              series={[{ key: 'sizeMb', label: t('analytics.storage.sizeMb') }]}
              height={Math.max(240, rows.length * 40)}
            />
          )}
        </div>
      </div>
      {rows.length > 0 ? (
        <Card>
          <CardBody>
            <SimpleTable
              caption={t('analytics.storage.byPurpose')}
              head={
                <>
                  <th scope="col" className={th}>
                    {t('analytics.storage.columns.purpose')}
                  </th>
                  <th scope="col" className={thNum}>
                    {t('analytics.storage.columns.size')}
                  </th>
                  <th scope="col" className={thNum}>
                    {t('analytics.storage.columns.files')}
                  </th>
                  <th scope="col" className={thNum}>
                    {t('analytics.storage.columns.share')}
                  </th>
                </>
              }
            >
              {rows.map((r) => (
                <tr key={r.purpose}>
                  <td className={td}>{t.dynamic(`enums.purpose.${r.purpose}`, r.purpose)}</td>
                  <td className={tdNum}>{formatBytes(r.bytes, t.locale)}</td>
                  <td className={tdNum}>{formatNumber(r.files, t.locale)}</td>
                  <td className={tdNum}>
                    {totalBytes > 0 ? formatPercent(r.bytes / totalBytes, t.locale) : '—'}
                  </td>
                </tr>
              ))}
            </SimpleTable>
          </CardBody>
        </Card>
      ) : null}
    </section>
  );
}

export async function ProcessingSection() {
  const [t, result] = await Promise.all([
    getTranslator(),
    load((api) => api.analytics.processing()),
  ]);
  if (!result.ok)
    return <ErrorState error={result.error} title={t('analytics.processing.title')} />;
  const p = result.data;

  return (
    <section
      id="processing"
      aria-labelledby="processing-heading"
      className="scroll-mt-20 space-y-4"
    >
      <h2 id="processing-heading" className="text-lg font-semibold">
        {t('analytics.processing.title')}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard
          label={t('analytics.processing.averageDuration')}
          value={formatSeconds(p.averageDurationSeconds)}
        />
        <StatCard
          label={t('analytics.processing.failures24h')}
          value={formatNumber(p.failuresLast24h, t.locale)}
          tone={p.failuresLast24h > 0 ? 'danger' : 'success'}
        />
      </div>
      <BarChartCard
        title={t('analytics.processing.byStatus')}
        xKey="status"
        xLabel={t('common.status')}
        data={p.byStatus.map((r) => ({
          status: t.dynamic(`enums.processing.${r.status}`, r.status),
          count: r.count,
        }))}
        series={[{ key: 'count', label: t('common.count') }]}
        height={240}
      />
      <Card aria-labelledby="recent-failures">
        <CardHeader id="recent-failures" title={t('analytics.processing.recentFailures')} />
        <CardBody>
          {p.recentFailures.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">
              {t('analytics.processing.noFailures')}
            </p>
          ) : (
            <SimpleTable
              caption={t('analytics.processing.recentFailures')}
              head={
                <>
                  <th scope="col" className={th}>
                    {t('analytics.processing.columns.video')}
                  </th>
                  <th scope="col" className={th}>
                    {t('analytics.processing.columns.author')}
                  </th>
                  <th scope="col" className={th}>
                    {t('analytics.processing.columns.error')}
                  </th>
                  <th scope="col" className={th}>
                    {t('analytics.processing.columns.failedAt')}
                  </th>
                </>
              }
            >
              {p.recentFailures.map((f) => (
                <tr key={`${f.videoId}-${f.failedAt}`}>
                  <td className={td}>
                    <Link
                      href={`/content/videos/${encodeURIComponent(f.videoId)}`}
                      className="block max-w-56 truncate font-medium hover:underline"
                    >
                      {truncate(f.caption || f.videoId, 60)}
                    </Link>
                  </td>
                  <td className={td}>{f.author ? `@${f.author.username}` : '—'}</td>
                  <td className={`${td} max-w-72 break-words text-bad`}>
                    {f.error ? truncate(f.error, 200) : '—'}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>
                    <DateTime value={f.failedAt} />
                  </td>
                </tr>
              ))}
            </SimpleTable>
          )}
        </CardBody>
      </Card>
    </section>
  );
}
