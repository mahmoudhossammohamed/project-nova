'use client';

import { useState } from 'react';
import { Permission } from '@nova/shared-contracts';
import { setHashtagBlockedAction } from '@/actions/content';
import { useServerAction } from '@/components/hooks/use-server-action';
import { useCan } from '@/components/layout/session-provider';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { useT } from '@/i18n/client';

export function HashtagActions({
  id,
  tag,
  blocked,
}: {
  id: string;
  tag: string;
  blocked: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const canManage = useCan(Permission.CATEGORIES_MANAGE);
  const [open, setOpen] = useState(false);
  const toggle = useServerAction(setHashtagBlockedAction, toast, {
    successMessage: blocked ? t('hashtags.toasts.unblocked') : t('hashtags.toasts.blocked'),
  });
  if (!canManage) return null;

  return (
    <>
      <Button size="sm" variant={blocked ? 'secondary' : 'danger'} onClick={() => setOpen(true)}>
        {blocked ? t('hashtags.actions.unblock') : t('hashtags.actions.block')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={
          blocked
            ? t('hashtags.dialogs.unblockTitle', { tag })
            : t('hashtags.dialogs.blockTitle', { tag })
        }
        description={
          blocked
            ? t('hashtags.dialogs.unblockDescription')
            : t('hashtags.dialogs.blockDescription')
        }
        confirmLabel={blocked ? t('hashtags.actions.unblock') : t('hashtags.actions.block')}
        tone={blocked ? 'primary' : 'danger'}
        size="sm"
        onConfirm={() => toggle.run({ id, isBlocked: !blocked })}
      />
    </>
  );
}
