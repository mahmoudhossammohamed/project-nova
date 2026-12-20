'use client';

import { useState } from 'react';
import { Permission } from '@nova/shared-contracts';
import { reprocessVideoAction, removeVideoAction, restoreVideoAction } from '@/actions/content';
import { useServerAction } from '@/components/hooks/use-server-action';
import { useCan } from '@/components/layout/session-provider';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { useT } from '@/i18n/client';

export function VideoActions({
  id,
  moderationStatus,
  processingStatus,
}: {
  id: string;
  moderationStatus: string;
  processingStatus: string;
}) {
  const t = useT();
  const toast = useToast();
  const canRemove = useCan(Permission.CONTENT_REMOVE);
  const [dialog, setDialog] = useState<'remove' | 'restore' | 'reprocess' | null>(null);
  const close = (open: boolean) => !open && setDialog(null);

  const remove = useServerAction(removeVideoAction, toast, {
    successMessage: t('videos.toasts.removed'),
  });
  const restore = useServerAction(restoreVideoAction, toast, {
    successMessage: t('videos.toasts.restored'),
  });
  const reprocess = useServerAction(reprocessVideoAction, toast, {
    successMessage: t('videos.toasts.reprocessing'),
  });

  if (!canRemove) return null;
  const removed = moderationStatus === 'REMOVED';
  const canReprocess =
    processingStatus === 'FAILED' ||
    processingStatus === 'READY' ||
    processingStatus === 'UPLOADED';

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {canReprocess ? (
          <Button variant="secondary" onClick={() => setDialog('reprocess')}>
            {t('videos.actions.reprocess')}
          </Button>
        ) : null}
        {removed ? (
          <Button variant="primary" onClick={() => setDialog('restore')}>
            {t('videos.actions.restore')}
          </Button>
        ) : (
          <Button variant="danger" onClick={() => setDialog('remove')}>
            {t('videos.actions.remove')}
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={dialog === 'remove'}
        onOpenChange={close}
        title={t('videos.dialogs.removeTitle')}
        description={t('videos.dialogs.removeDescription')}
        confirmLabel={t('videos.actions.remove')}
        tone="danger"
        reason={{ required: true, label: t('videos.dialogs.reasonLabel') }}
        onConfirm={({ reason }) => remove.run({ id, reason })}
      />
      <ConfirmDialog
        open={dialog === 'restore'}
        onOpenChange={close}
        title={t('videos.dialogs.restoreTitle')}
        description={t('videos.dialogs.restoreDescription')}
        confirmLabel={t('videos.actions.restore')}
        onConfirm={() => restore.run({ id })}
      />
      <ConfirmDialog
        open={dialog === 'reprocess'}
        onOpenChange={close}
        title={t('videos.dialogs.reprocessTitle')}
        description={t('videos.dialogs.reprocessDescription')}
        confirmLabel={t('videos.actions.reprocess')}
        onConfirm={() => reprocess.run({ id })}
      />
    </>
  );
}
