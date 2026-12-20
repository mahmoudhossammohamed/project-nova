import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Permission } from '@nova/shared-contracts';
import { VideoActions } from '@/components/content/video-actions';
import { HlsPlayer } from '@/components/media/hls-player';
import { Badge, StatusPill } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DateTime } from '@/components/ui/datetime';
import { DescriptionList } from '@/components/ui/description-list';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import { formatBytes, formatDurationMs, formatNumber, truncate } from '@/lib/format';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('videos.title') };
}

export default async function VideoDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission(Permission.CONTENT_READ);
  const [{ id }, t] = await Promise.all([params, getTranslator()]);
  const result = await load((api) => api.videos.get(id));
  if (!result.ok) {
    if (result.error.status === 404) notFound();
    return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  }
  const v = result.data;
  const n = (x: number) => formatNumber(x, t.locale);
  const playback = v.playback;

  return (
    <>
      <PageHeader
        title={v.caption ? truncate(v.caption, 90) : t('videos.untitled')}
        badge={
          <>
            <StatusPill kind="processing" value={v.processingStatus} />
            <StatusPill kind="moderationStatus" value={v.moderationStatus} />
            <StatusPill kind="visibility" value={v.visibility} />
            {v.deletedAt ? <Badge tone="danger">{t('videos.detail.deletedAt')}</Badge> : null}
          </>
        }
        actions={
          <VideoActions
            id={v.id}
            moderationStatus={v.moderationStatus}
            processingStatus={v.processingStatus}
          />
        }
      />

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title={t('videos.detail.preview')} />
            <CardBody>
              <HlsPlayer
                hlsUrl={playback.hlsUrl}
                mp4Url={playback.mp4Url}
                poster={playback.thumbnailUrl}
                className="mx-auto max-w-sm"
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title={t('videos.detail.stats')} />
            <CardBody>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {(
                  [
                    ['views', v.stats.views],
                    ['likes', v.stats.likes],
                    ['comments', v.stats.comments],
                    ['shares', v.stats.shares],
                    ['saves', v.stats.saves],
                  ] as const
                ).map(([key, value]) => (
                  <div key={key} className="rounded-lg bg-subtle p-3">
                    <dt className="text-xs text-muted">{t(`videos.detail.${key}`)}</dt>
                    <dd className="mt-1 text-xl font-semibold tabular-nums">{n(value)}</dd>
                  </div>
                ))}
              </dl>
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6 lg:col-span-3">
          <Card>
            <CardBody>
              <DescriptionList
                items={[
                  {
                    label: t('videos.detail.caption'),
                    value: v.caption ? (
                      <span className="whitespace-pre-wrap">{v.caption}</span>
                    ) : null,
                  },
                  {
                    label: t('videos.detail.description'),
                    value: v.description ? (
                      <span className="whitespace-pre-wrap">{v.description}</span>
                    ) : null,
                  },
                  {
                    label: t('videos.detail.hashtags'),
                    value:
                      v.hashtags.length > 0 ? (
                        <span className="flex flex-wrap gap-1.5">
                          {v.hashtags.map((h) => (
                            <Badge key={h} tone="brand">
                              #{h}
                            </Badge>
                          ))}
                        </span>
                      ) : (
                        <span className="text-muted">{t('videos.detail.noHashtags')}</span>
                      ),
                  },
                  {
                    label: t('videos.detail.category'),
                    value: v.category?.name ?? t('videos.detail.noCategory'),
                  },
                  {
                    label: t('videos.detail.author'),
                    value: (
                      <Link
                        href={`/users/${encodeURIComponent(v.author.id)}`}
                        className="text-brand hover:underline"
                      >
                        {v.author.displayName || v.author.username} (@{v.author.username})
                      </Link>
                    ),
                  },
                  {
                    label: t('videos.detail.allowComments'),
                    value: v.allowComments ? t('common.yes') : t('common.no'),
                  },
                  {
                    label: t('videos.detail.sound'),
                    value: v.sound
                      ? v.sound.isOriginal
                        ? t('videos.detail.originalSound')
                        : [v.sound.title, v.sound.artist].filter(Boolean).join(' – ')
                      : null,
                  },
                  {
                    label: t('videos.detail.publishedAt'),
                    value: v.publishedAt ? <DateTime value={v.publishedAt} /> : null,
                  },
                  { label: t('videos.detail.uploadedAt'), value: <DateTime value={v.createdAt} /> },
                  {
                    label: t('videos.detail.updatedAt'),
                    value: v.updatedAt ? <DateTime value={v.updatedAt} /> : null,
                  },
                  {
                    label: t('videos.detail.deletedAt'),
                    value: v.deletedAt ? <DateTime value={v.deletedAt} /> : null,
                  },
                ]}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('videos.detail.moderation')} />
            <CardBody>
              <DescriptionList
                items={[
                  {
                    label: t('videos.columns.moderation'),
                    value: <StatusPill kind="moderationStatus" value={v.moderationStatus} />,
                  },
                  { label: t('videos.detail.moderationReason'), value: v.moderationReason },
                ]}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('videos.detail.processing')} />
            <CardBody className="space-y-4">
              <DescriptionList
                items={[
                  {
                    label: t('videos.detail.processingStatus'),
                    value: <StatusPill kind="processing" value={v.processingStatus} />,
                  },
                  {
                    label: t('videos.detail.duration'),
                    value:
                      playback.durationMs !== null ? formatDurationMs(playback.durationMs) : null,
                  },
                  {
                    label: t('videos.detail.resolution'),
                    value:
                      playback.width && playback.height
                        ? `${playback.width}×${playback.height}`
                        : null,
                  },
                  {
                    label: t('videos.detail.size'),
                    value: v.sizeBytes !== null ? formatBytes(v.sizeBytes, t.locale) : null,
                  },
                  { label: t('videos.detail.mimeType'), value: v.mimeType },
                ]}
              />
              {v.processingError ? (
                <div
                  role="alert"
                  className="rounded-lg border border-bad/30 bg-bad-soft p-3 text-sm"
                >
                  <p className="font-medium text-bad">{t('videos.detail.processingError')}</p>
                  <pre className="mt-1 font-mono text-xs break-words whitespace-pre-wrap text-fg">
                    {v.processingError}
                  </pre>
                </div>
              ) : null}
              {v.renditions.length > 0 ? (
                <div className="overflow-x-auto rounded-lg border border-line">
                  <table className="w-full text-sm">
                    <caption className="sr-only">{t('videos.detail.renditions')}</caption>
                    <thead className="bg-subtle text-xs text-muted">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-start font-semibold">
                          {t('videos.detail.renditionName')}
                        </th>
                        <th scope="col" className="px-3 py-2 text-start font-semibold">
                          {t('videos.detail.resolution')}
                        </th>
                        <th scope="col" className="px-3 py-2 text-end font-semibold">
                          {t('videos.detail.bitrate')}
                        </th>
                        <th scope="col" className="px-3 py-2 text-end font-semibold">
                          {t('videos.detail.size')}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {v.renditions.map((r) => (
                        <tr key={r.name}>
                          <th scope="row" className="px-3 py-2 text-start font-medium">
                            {r.name}
                          </th>
                          <td className="px-3 py-2">
                            {r.width && r.height ? `${r.width}×${r.height}` : '—'}
                          </td>
                          <td className="px-3 py-2 text-end">
                            {r.bitrateKbps !== null ? `${n(r.bitrateKbps)} kbps` : '—'}
                          </td>
                          <td className="px-3 py-2 text-end">
                            {formatBytes(r.sizeBytes, t.locale)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
