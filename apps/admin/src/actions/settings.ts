'use server';

import { Permission } from '@nova/shared-contracts';
import type { ActionResult } from '@/lib/actions/types';
import { runAction } from '@/lib/actions/run-action';
import { updateSettingSchema } from '@/lib/validation/schemas';

export async function updateSettingAction(input: {
  key: string;
  value: unknown;
}): Promise<ActionResult> {
  return runAction({
    permission: Permission.SETTINGS_WRITE,
    schema: updateSettingSchema,
    input,
    handler: async ({ key, value }, { api }) => {
      await api.settings.update(key, value);
    },
  });
}
