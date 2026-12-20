import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Permission } from '@nova/shared-contracts';
import { AddNoteForm, CaseActions } from '@/components/moderation/case-actions';
import { ActionItem, ReportItem, targetHref } from '@/components/moderation/history-items';
import { Badge, StatusPill } from '@/components/ui/badge';
import { priorityTone } from '@/components/ui/tones';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DateTime } from '@/components/ui/datetime';
import { DescriptionList } from '@/components/ui/description-list';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { UserCell } from '@/components/ui/user-cell';
import { load } from '@/lib/api/server';
import type { AutoFlagView, CaseTarget } from '@/lib/api/schemas';
import { requirePermission } from '@/lib/auth/guards';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  return { title: (await getTranslator())('cases.detail.caseNumber', { id: id.slice(0, 8) }) };
}

export default async function CaseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission(Permission.MODERATION_REVIEW);
  const [{ id }, t] = await Promise.all([params, getTranslator()]);
  const result = await load((api) => api.moderation.caseDetail(id));
  if (!result.ok) {
    if (result.error.status === 404) notFound();
    return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  }
  const c = result.data;
  const target = c.target ?? c.preview;

  return (
    <>
      <PageHeader
        title={t('cases.detail.caseNumber', { id: c.id.slice(0, 8) })}
        badge={
          <>
            <StatusPill kind="caseStatus" value={c.status} />
            <Badge tone={priorityTone(c.priority)}>
              {t('cases.priorityLabel', { n: c.priority })}
            </Badge>
          </>
        }
        actions={
          <CaseActions
            id={c.id}
            status={c.status}
            assigned={c.assignee?.id === session.user.id}
            canRemove={c.targetType !== 'USER'}
          />
        }
      />

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <Card aria-labelledby="case-target">
            <CardHeader id="case-target" title={t('cases.detail.target')} />
            <CardBody className="space-y-4">
              <TargetPreview type={c.targetType} id={c.targetId} target={target} />
              <DescriptionList
                items={[
                  {
                    label: t('cases.detail.assignee'),
                    value: c.assignee ? <UserCell user={c.assignee} /> : null,
                  },
                  { label: t('cases.detail.opened'), value: <DateTime value={c.createdAt} /> },
                  ...(c.status === 'RESOLVED'
                    ? [
                        {
                          label: t('cases.detail.resolution'),
                          value: c.resolution ? (
                            <StatusPill kind="resolution" value={c.resolution} />
                          ) : null,
                        },
                        { label: t('cases.detail.resolutionNote'), value: c.resolutionNote },
                        {
                          label: t('cases.detail.resolvedBy'),
                          value: c.resolvedBy ? `@${c.resolvedBy.username}` : null,
                        },
                        {
                          label: t('cases.detail.resolvedAt'),
                          value: c.resolvedAt ? <DateTime value={c.resolvedAt} /> : null,
                        },
                      ]
                    : []),
                ]}
              />
            </CardBody>
          </Card>

          <Card aria-labelledby="case-reports">
            <CardHeader
              id="case-reports"
              title={t('cases.detail.reports')}
              description={String(c.reports.length)}
            />
            <CardBody>
              {c.reports.length === 0 ? (
                <p className="text-sm text-muted">{t('cases.detail.noReports')}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {c.reports.map((r) => (
                    <ReportItem key={r.id} report={r} />
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>

          <Card aria-labelledby="case-flags">
            <CardHeader
              id="case-flags"
              title={t('cases.detail.flags')}
              description={t('cases.detail.flagsDescription')}
            />
            <CardBody>
              <p className="mb-3 inline-flex items-center gap-2 rounded-md border border-warn/30 bg-warn-soft px-2.5 py-1 text-xs font-medium text-warn">
                <span aria-hidden="true">⚠</span>
                {t('cases.detail.flagsNotice')}
              </p>
              {c.flags.length === 0 ? (
                <p className="text-sm text-muted">{t('cases.detail.noFlags')}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {c.flags.map((f) => (
                    <FlagItem key={f.id} flag={f} />
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6 lg:col-span-2">
          <Card aria-labelledby="case-notes">
            <CardHeader id="case-notes" title={t('cases.detail.notes')} />
            <CardBody className="space-y-4">
              {c.notes.length === 0 ? (
                <p className="text-sm text-muted">{t('cases.detail.noNotes')}</p>
              ) : (
                <ol className="space-y-3">
                  {c.notes.map((n) => (
                    <li key={n.id} className="rounded-lg bg-subtle p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                        <span className="font-medium text-fg">@{n.author.username}</span>
                        <DateTime value={n.createdAt} />
                      </div>
                      <p className="mt-1 text-sm break-words whitespace-pre-wrap">{n.body}</p>
                    </li>
                  ))}
                </ol>
              )}
              <AddNoteForm id={c.id} />
            </CardBody>
          </Card>

          <Card aria-labelledby="case-history">
            <CardHeader id="case-history" title={t('cases.detail.history')} />
            <CardBody>
              {c.actions.length === 0 ? (
                <p className="text-sm text-muted">{t('cases.detail.noHistory')}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {c.actions.map((a) => (
                    <ActionItem key={a.id} action={a} />
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}

async function TargetPreview({
  type,
  id,
  target,
}: {
  type: string;
  id: string;
  target: CaseTarget | null;
}) {
  const t = await getTranslator();
  const href = targetHref(type, id);
  if (!target || !target.exists) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill kind="targetType" value={type} />
        <code className="text-xs">{id}</code>
        <p className="w-full text-sm text-muted">{t('cases.detail.targetMissing')}</p>
      </div>
    );
  }
  return (
    <div className="flex gap-4">
      {target.thumbnailUrl ? (
        <div className="h-28 w-20 shrink-0 overflow-hidden rounded-lg bg-subtle">
          {/* eslint-disable-next-line @next/next/no-img-element -- signed CDN URL from the API; next/image would need remote patterns */}
          <img
            src={target.thumbnailUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="size-full object-cover"
          />
        </div>
      ) : null}
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill kind="targetType" value={type} />
          {target.status ? <Badge tone="neutral">{target.status}</Badge> : null}
        </div>
        {target.title ? <p className="font-medium break-words">{target.title}</p> : null}
        {target.excerpt ? (
          <p className="text-sm break-words whitespace-pre-wrap text-muted">{target.excerpt}</p>
        ) : null}
        {target.author ? <UserCell user={target.author} /> : null}
        {href ? (
          <Link href={href} className="inline-block text-sm text-brand hover:underline">
            {t('cases.detail.openTarget')}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

async function FlagItem({ flag }: { flag: AutoFlagView }) {
  const t = await getTranslator();
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill kind="flagSource" value={flag.source} />
          {flag.rule ? (
            <span className="text-sm">{t('cases.detail.flagRule', { name: flag.rule.name })}</span>
          ) : null}
          {flag.provider ? (
            <span className="text-sm">
              {t('cases.detail.flagProvider', { name: flag.provider })}
            </span>
          ) : null}
        </div>
        <span className="text-xs text-muted">
          <DateTime value={flag.createdAt} />
        </span>
      </div>
      {flag.labels.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {flag.labels.map((l) => (
            <li key={l.label}>
              <Badge tone="warning">
                {l.score === null
                  ? l.label
                  : t('cases.detail.flagScore', {
                      label: l.label,
                      score: Math.round(l.score <= 1 ? l.score * 100 : l.score),
                    })}
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {flag.excerpt ? (
        <p className="mt-1 text-sm break-words text-muted">“{flag.excerpt}”</p>
      ) : null}
    </li>
  );
}
