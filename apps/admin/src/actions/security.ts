'use server';

import { z } from 'zod';
import type { MfaSetup } from '@/lib/api/schemas';
import type { ActionResult } from '@/lib/actions/types';
import { runAction } from '@/lib/actions/run-action';
import { mfaEnableSchema, mfaReauthSchema } from '@/lib/validation/schemas';

/**
 * Self-service second-factor management for the signed-in staff user. No admin permission is needed
 * (the API only requires a valid session); tokens stay on the server, the browser only sees results.
 */

type ReauthInput = { password: string; mfaCode?: string; recoveryCode?: string };

const reauthBody = ({ password, mfaCode, recoveryCode }: z.output<typeof mfaReauthSchema>) => ({
  password,
  ...(mfaCode ? { mfaCode } : recoveryCode ? { recoveryCode } : {}),
});

export async function startMfaSetupAction(): Promise<ActionResult<MfaSetup>> {
  return runAction({
    schema: z.object({}),
    input: {},
    handler: (_data, { api }) => api.mfa.setup(),
  });
}

export async function enableMfaAction(input: {
  code: string;
}): Promise<ActionResult<{ recoveryCodes: string[] }>> {
  return runAction({
    schema: mfaEnableSchema,
    input,
    handler: ({ code }, { api }) => api.mfa.enable({ code }),
  });
}

export async function disableMfaAction(input: ReauthInput): Promise<ActionResult> {
  return runAction({
    schema: mfaReauthSchema,
    input,
    handler: async (data, { api }) => {
      await api.mfa.disable(reauthBody(data));
    },
  });
}

export async function regenerateRecoveryCodesAction(
  input: ReauthInput,
): Promise<ActionResult<{ recoveryCodes: string[] }>> {
  return runAction({
    schema: mfaReauthSchema,
    input,
    handler: (data, { api }) => api.mfa.regenerateRecoveryCodes(reauthBody(data)),
  });
}
