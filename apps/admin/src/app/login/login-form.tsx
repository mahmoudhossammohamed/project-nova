'use client';

import { useActionState, useState } from 'react';
import { loginAction, type LoginState } from '@/actions/auth';
import { Button } from '@/components/ui/button';
import { FormError, TextField } from '@/components/ui/form';
import { useT } from '@/i18n/client';

const ERRORS = {
  invalid: 'auth.invalid',
  rate_limited: 'auth.rateLimited',
  unavailable: 'auth.unavailable',
  validation: 'auth.validation',
} as const;

type Field = 'identifier' | 'password' | 'mfaCode' | 'recoveryCode';

export function LoginForm({ returnTo, notice }: { returnTo: string; notice: string | null }) {
  const t = useT();
  const [state, formAction, pending] = useActionState<LoginState, FormData>(loginAction, {});
  const [useRecovery, setUseRecovery] = useState(false);
  // "Use a different account" dismisses the code step for the current result only.
  const [dismissed, setDismissed] = useState<LoginState | null>(null);
  const mfaStep = Boolean(state.mfa) && dismissed !== state;
  const fieldError = (field: Field) => {
    const key = state.fieldErrors?.[field];
    return key ? t.dynamic(key, t('validation.required')) : null;
  };

  return (
    <form action={formAction} noValidate className="space-y-4">
      <input type="hidden" name="returnTo" value={returnTo} />
      {notice && !state.error ? (
        <p
          role="status"
          className="rounded-md border border-info/30 bg-info-soft px-3 py-2 text-sm text-info"
        >
          {notice}
        </p>
      ) : null}
      {state.error === 'mfa_required' && mfaStep ? (
        <p
          role="status"
          className="rounded-md border border-info/30 bg-info-soft px-3 py-2 text-sm text-info"
        >
          {t('auth.mfaPrompt')}
        </p>
      ) : null}
      {state.error === 'mfa_invalid' && mfaStep ? (
        <FormError>{t(useRecovery ? 'auth.recoveryInvalid' : 'auth.mfaInvalid')}</FormError>
      ) : null}
      {state.error && state.error !== 'mfa_required' && state.error !== 'mfa_invalid' ? (
        <FormError>{t(ERRORS[state.error])}</FormError>
      ) : null}

      {mfaStep ? (
        <>
          <input type="hidden" name="identifier" value={state.identifier ?? ''} />
          <p className="text-sm text-muted">
            {t('auth.mfaSigningInAs', { identifier: state.identifier ?? '' })}
          </p>
          <TextField
            label={t('auth.password')}
            name="password"
            type="password"
            autoComplete="current-password"
            required
            help={t('auth.mfaPasswordAgain')}
            error={fieldError('password')}
          />
          {useRecovery ? (
            <TextField
              key="recovery"
              label={t('auth.recoveryCode')}
              name="recoveryCode"
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={40}
              required
              help={t('auth.recoveryHelp')}
              error={fieldError('recoveryCode') ?? fieldError('mfaCode')}
            />
          ) : (
            <TextField
              key="code"
              label={t('auth.mfaCode')}
              name="mfaCode"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              spellCheck={false}
              maxLength={14}
              required
              help={t('auth.mfaHelp')}
              error={fieldError('mfaCode')}
            />
          )}
        </>
      ) : (
        <>
          <TextField
            label={t('auth.identifier')}
            name="identifier"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            defaultValue={state.identifier ?? ''}
            error={fieldError('identifier')}
          />
          <TextField
            label={t('auth.password')}
            name="password"
            type="password"
            autoComplete="current-password"
            required
            error={fieldError('password')}
          />
        </>
      )}
      <Button type="submit" variant="primary" className="w-full" loading={pending}>
        {pending ? t('auth.submitting') : mfaStep ? t('auth.mfaSubmit') : t('auth.submit')}
      </Button>
      {mfaStep ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <button
            type="button"
            onClick={() => setUseRecovery((v) => !v)}
            className="text-brand hover:underline"
          >
            {useRecovery ? t('auth.useAuthenticator') : t('auth.useRecovery')}
          </button>
          <button
            type="button"
            onClick={() => {
              setDismissed(state);
              setUseRecovery(false);
            }}
            className="text-muted hover:text-fg hover:underline"
          >
            {t('auth.mfaBack')}
          </button>
        </div>
      ) : null}
    </form>
  );
}
