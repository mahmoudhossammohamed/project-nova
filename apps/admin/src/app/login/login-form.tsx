'use client';

import { useActionState } from 'react';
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

export function LoginForm({ returnTo, notice }: { returnTo: string; notice: string | null }) {
  const t = useT();
  const [state, formAction, pending] = useActionState<LoginState, FormData>(loginAction, {});
  const fieldError = (field: 'identifier' | 'password') => {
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
      {state.error ? <FormError>{t(ERRORS[state.error])}</FormError> : null}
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
      <Button type="submit" variant="primary" className="w-full" loading={pending}>
        {pending ? t('auth.submitting') : t('auth.submit')}
      </Button>
    </form>
  );
}
