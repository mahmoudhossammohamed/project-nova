'use client';

import { useState } from 'react';
import { StatusPill } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateTime } from '@/components/ui/datetime';
import { DescriptionList } from '@/components/ui/description-list';
import { Dialog } from '@/components/ui/dialog';
import { JsonViewer } from '@/components/ui/json-viewer';
import type { AuditLogView } from '@/lib/api/schemas';
import { useT } from '@/i18n/client';

/** Opens one audit entry with its raw metadata (rendered as inert text, secrets redacted by `JsonViewer`). */
export function AuditDetails({ entry }: { entry: AuditLogView }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        {t('audit.details.view')}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t('audit.details.title')}
        description={entry.action}
        size="lg"
        footer={
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {t('common.close')}
          </Button>
        }
      >
        <div className="space-y-4">
          <DescriptionList
            items={[
              { label: t('audit.columns.when'), value: <DateTime value={entry.createdAt} /> },
              {
                label: t('audit.columns.actor'),
                value: entry.actor ? `@${entry.actor.username}` : t('audit.details.system'),
              },
              {
                label: t('audit.details.actorRole'),
                value: entry.actorRole ? <StatusPill kind="role" value={entry.actorRole} /> : null,
              },
              {
                label: t('audit.columns.entity'),
                value: entry.entityType
                  ? `${entry.entityType}${entry.entityId ? ` · ${entry.entityId}` : ''}`
                  : null,
              },
              { label: t('audit.columns.ip'), value: entry.ipAddress },
              { label: t('audit.details.userAgent'), value: entry.userAgent },
            ]}
          />
          <div>
            <h3 className="mb-2 text-sm font-semibold">{t('audit.details.metadata')}</h3>
            {Object.keys(entry.metadata).length === 0 ? (
              <p className="text-sm text-muted">{t('audit.details.noMetadata')}</p>
            ) : (
              <JsonViewer data={entry.metadata} />
            )}
          </div>
        </div>
      </Dialog>
    </>
  );
}
