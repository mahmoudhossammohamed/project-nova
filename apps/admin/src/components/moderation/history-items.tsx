import Link from 'next/link';
import { StatusPill } from '@/components/ui/badge';
import { DateTime } from '@/components/ui/datetime';
import { JsonViewer } from '@/components/ui/json-viewer';
import type { ModerationActionView, ReportView } from '@/lib/api/schemas';
import { getTranslator } from '@/i18n/server';

export function targetHref(type: string | null, id: string | null): string | undefined {
  if (!type || !id) return undefined;
  const safe = encodeURIComponent(id);
  if (type === 'USER') return `/users/${safe}`;
  if (type === 'VIDEO') return `/content/videos/${safe}`;
  return undefined;
}

/** One moderation action (immutable history entry). */
export async function ActionItem({
  action,
  showTarget = false,
}: {
  action: ModerationActionView;
  showTarget?: boolean;
}) {
  const t = await getTranslator();
  const href = targetHref(action.targetType, action.targetId);
  const targetLabel = action.targetType
    ? `${t.dynamic(`enums.targetType.${action.targetType}`, action.targetType)} · ${action.targetId}`
    : null;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill kind="actionType" value={action.action} />
          {showTarget && targetLabel ? (
            <span className="text-xs text-muted">
              {href ? (
                <Link href={href} className="hover:underline">
                  {targetLabel}
                </Link>
              ) : (
                targetLabel
              )}
            </span>
          ) : null}
        </div>
        <span className="text-xs text-muted">
          <DateTime value={action.createdAt} />
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">
        {t('users.detail.actionBy', { name: `@${action.moderator.username}` })}
      </p>
      {action.reason ? <p className="mt-1 text-sm break-words">{action.reason}</p> : null}
      {Object.keys(action.metadata).length > 0 ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-muted">{t('common.details')}</summary>
          <JsonViewer data={action.metadata} className="mt-2" />
        </details>
      ) : null}
    </li>
  );
}

export async function ReportItem({ report }: { report: ReportView }) {
  const t = await getTranslator();
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {t.dynamic(`enums.reportReason.${report.reason}`, report.reason)}
        </span>
        <span className="text-xs text-muted">
          <DateTime value={report.createdAt} />
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">
        {t('users.detail.reportedBy', { name: `@${report.reporter.username}` })}
      </p>
      {report.details ? <p className="mt-1 text-sm break-words">{report.details}</p> : null}
    </li>
  );
}
