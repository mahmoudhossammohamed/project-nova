import Link from 'next/link';
import { Badge, StatusPill } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DateTime } from '@/components/ui/datetime';
import { DescriptionList } from '@/components/ui/description-list';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { JsonViewer } from '@/components/ui/json-viewer';
import { Pagination } from '@/components/ui/pagination';
import { ActionItem, ReportItem } from '@/components/moderation/history-items';
import type { AdminUserDetail } from '@/lib/api/schemas';
import { load } from '@/lib/api/server';
import { formatNumber } from '@/lib/format';
import { parseListParams, toApiQuery, type SearchParams } from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';

export async function UserOverviewTab({ user }: { user: AdminUserDetail }) {
  const t = await getTranslator();
  const n = (v: number) => formatNumber(v, t.locale);
  const verification = user.verification;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <Card>
          <CardHeader title={t('users.detail.profile')} />
          <CardBody>
            <DescriptionList
              items={[
                { label: t('users.detail.bio'), value: user.profile.bio },
                { label: t('users.detail.title'), value: user.profile.professionalTitle },
                { label: t('users.detail.location'), value: user.profile.location },
                { label: t('users.detail.website'), value: user.profile.website },
                {
                  label: t('users.detail.privateAccount'),
                  value: user.isPrivate ? t('common.yes') : t('common.no'),
                },
              ]}
            />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('users.detail.counts')} />
          <CardBody>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {(
                [
                  ['followers', user.counts.followers],
                  ['following', user.counts.following],
                  ['videos', user.counts.videos],
                  ['comments', user.counts.comments],
                  ['likesReceived', user.counts.likesReceived],
                  ['reportsFiled', user.counts.reportsFiled],
                  ['reportsAgainst', user.counts.reportsAgainst],
                  ['openReports', user.counts.openReports],
                ] as const
              ).map(([key, value]) => (
                <div key={key} className="rounded-lg bg-subtle p-3">
                  <dt className="text-xs text-muted">{t(`users.detail.${key}`)}</dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums">{n(value)}</dd>
                </div>
              ))}
            </dl>
          </CardBody>
        </Card>
      </div>
      <div className="space-y-6">
        <Card>
          <CardHeader title={t('users.detail.account')} />
          <CardBody>
            <DescriptionList
              columns={1}
              items={[
                { label: t('users.detail.email'), value: user.email },
                {
                  label: t('users.detail.emailVerified'),
                  value: user.emailVerified ? t('common.yes') : t('common.no'),
                },
                ...(user.phoneVerified !== null
                  ? [
                      {
                        label: t('users.detail.phoneVerified'),
                        value: user.phoneVerified ? t('common.yes') : t('common.no'),
                      },
                    ]
                  : []),
                ...(user.mfaEnabled !== null
                  ? [
                      {
                        label: t('users.detail.mfaEnabled'),
                        value: user.mfaEnabled ? t('common.yes') : t('common.no'),
                      },
                    ]
                  : []),
                ...(user.accountType !== null
                  ? [
                      {
                        label: t('users.detail.accountType'),
                        value: t.dynamic(`enums.accountType.${user.accountType}`, user.accountType),
                      },
                    ]
                  : []),
                {
                  label: t('users.columns.status'),
                  value: <StatusPill kind="userStatus" value={user.status} />,
                },
                { label: t('users.detail.statusReason'), value: user.statusReason },
                {
                  label: t('users.detail.suspendedUntil'),
                  value: user.suspendedUntil ? <DateTime value={user.suspendedUntil} /> : null,
                },
                {
                  label: t('users.detail.deletionScheduled'),
                  value: user.deletionScheduledAt ? (
                    <DateTime value={user.deletionScheduledAt} />
                  ) : null,
                },
                {
                  label: t('users.detail.verifiedAt'),
                  value: user.verifiedAt ? <DateTime value={user.verifiedAt} /> : null,
                },
                { label: t('users.detail.joined'), value: <DateTime value={user.createdAt} /> },
                {
                  label: t('users.detail.lastActive'),
                  value: <DateTime value={user.lastActiveAt} fallback={t('common.never')} />,
                },
              ]}
            />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('users.detail.verification')} />
          <CardBody>
            {verification ? (
              <div className="space-y-2 text-sm">
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusPill kind="verificationStatus" value={verification.status} />
                  {verification.isAppeal ? (
                    <Badge tone="brand">{t('verification.appeal')}</Badge>
                  ) : null}
                </div>
                <p>
                  <DateTime value={verification.createdAt} />
                </p>
                {verification.expiresAt ? (
                  <p className="text-muted">
                    {t('verification.dialogs.expiresAt')}:{' '}
                    <DateTime value={verification.expiresAt} dateOnly />
                  </p>
                ) : null}
                {verification.reviewNote ? (
                  <p className="text-muted">{verification.reviewNote}</p>
                ) : null}
                <Link href="/verification" className="text-brand hover:underline">
                  {t('nav.verification')}
                </Link>
              </div>
            ) : (
              <p className="text-sm text-muted">{t('users.detail.noVerification')}</p>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

export async function UserModerationTab({ user }: { user: AdminUserDetail }) {
  const t = await getTranslator();
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title={t('users.detail.recentActions')} />
        <CardBody>
          {user.recentActions.length === 0 ? (
            <p className="text-sm text-muted">{t('users.detail.noActions')}</p>
          ) : (
            <ul className="divide-y divide-line">
              {user.recentActions.map((a) => (
                <ActionItem key={a.id} action={a} />
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader
          title={t('users.detail.openReportsTitle')}
          actions={
            user.openReports.length > 0 ? (
              <Badge tone="warning">{formatNumber(user.openReports.length, t.locale)}</Badge>
            ) : undefined
          }
        />
        <CardBody>
          {user.openReports.length === 0 ? (
            <p className="text-sm text-muted">{t('users.detail.noOpenReports')}</p>
          ) : (
            <ul className="divide-y divide-line">
              {user.openReports.map((r) => (
                <ReportItem key={r.id} report={r} />
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

export async function UserActivityTab({ id, sp }: { id: string; sp: SearchParams }) {
  const t = await getTranslator();
  const params = parseListParams(sp, { searchable: false, defaultPageSize: 20 });
  const result = await load((api) => api.users.activity(id, toApiQuery(params)));
  if (!result.ok) return <ErrorState error={result.error} title={t('errors.loadFailed')} />;
  const { items, ...pagination } = result.data;
  if (items.length === 0) return <EmptyState title={t('users.detail.activityEmpty')} />;
  return (
    <Card>
      <CardHeader title={t('users.detail.activityTitle')} />
      <CardBody>
        <ol className="relative space-y-5 border-s border-line ps-5">
          {items.map((item) => (
            <li key={item.id} className="relative">
              <span
                aria-hidden="true"
                className="absolute -start-[1.65rem] top-1.5 size-2.5 rounded-full bg-brand"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{item.summary || item.action}</span>
                <span className="text-xs text-muted">
                  <DateTime value={item.createdAt} />
                </span>
              </div>
              <p className="text-xs text-muted">
                {item.type} · {item.action}
                {item.entityType
                  ? ` · ${item.entityType}${item.entityId ? ` ${item.entityId}` : ''}`
                  : ''}
              </p>
              {Object.keys(item.metadata).length > 0 ? (
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-muted">
                    {t('common.details')}
                  </summary>
                  <JsonViewer data={item.metadata} className="mt-2" />
                </details>
              ) : null}
            </li>
          ))}
        </ol>
        <Pagination {...pagination} />
      </CardBody>
    </Card>
  );
}
