'use client';

import { useState } from 'react';
import { Permission } from '@nova/shared-contracts';
import { removeCommentAction, restoreCommentAction } from '@/actions/content';
import { useServerAction } from '@/components/hooks/use-server-action';
import { useCan } from '@/components/layout/session-provider';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { useT } from '@/i18n/client';

export function CommentActions({ id, removed }: { id: string; removed: boolean }) {
  const t = useT();
  const toast = useToast();
  const canRemove = useCan(Permission.CONTENT_REMOVE);
  const [open, setOpen] = useState(false);
  const remove = useServerAction(removeCommentAction, toast, {
    successMessage: t('comments.toasts.removed'),
  });
  const restore = useServerAction(restoreCommentAction, toast, {
    successMessage: t('comments.toasts.restored'),
  });
  if (!canRemove) return null;

  return (
    <>
      <Button size="sm" variant={removed ? 'secondary' : 'danger'} onClick={() => setOpen(true)}>
        {removed ? t('comments.actions.restore') : t('comments.actions.remove')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={removed ? t('comments.dialogs.restoreTitle') : t('comments.dialogs.removeTitle')}
        description={
          removed
            ? t('comments.dialogs.restoreDescription')
            : t('comments.dialogs.removeDescription')
        }
        confirmLabel={removed ? t('comments.actions.restore') : t('comments.actions.remove')}
        tone={removed ? 'primary' : 'danger'}
        size="sm"
        onConfirm={() => (removed ? restore.run({ id }) : remove.run({ id }))}
      />
    </>
  );
}
