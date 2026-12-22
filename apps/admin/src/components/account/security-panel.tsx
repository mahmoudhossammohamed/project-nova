'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  disableMfaAction,
  enableMfaAction,
  regenerateRecoveryCodesAction,
  startMfaSetupAction,
} from '@/actions/security';
import { useServerAction } from '@/components/hooks/use-server-action';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DescriptionList } from '@/components/ui/description-list';
import { FormError, TextField } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import { useT } from '@/i18n/client';
import type { ActionResult } from '@/lib/actions/types';
import type { MfaSetup, MfaStatus } from '@/lib/api/schemas';

type Reauth = { password: string; mfaCode?: string; recoveryCode?: string };
type Mode = 'idle' | 'disable' | 'regenerate';

function CopyButton({ value, label }: { value: string; label: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Button size="sm" onClick={() => void copy()} aria-label={`${t('common.copy')}: ${label}`}>
      {copied ? t('common.copied') : t('common.copy')}
    </Button>
  );
}

function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted">{label}</p>
        <p className="font-mono text-sm break-all">{value}</p>
      </div>
      <CopyButton value={value} label={label} />
    </div>
  );
}

/** Recovery codes are only ever shown here, once; the caller drops them when dismissed. */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const t = useT();
  const text = codes.join('\n');
  return (
    <Card aria-labelledby="recovery-codes-title" className="border-warn/40">
      <CardHeader
        id="recovery-codes-title"
        title={t('security.recovery.title')}
        description={t('security.recovery.description')}
      />
      <CardBody className="space-y-4">
        <p
          role="note"
          className="rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-sm text-warn"
        >
          {t('security.recovery.warning')}
        </p>
        <ul
          aria-label={t('security.recovery.title')}
          className="grid grid-cols-1 gap-2 font-mono text-sm sm:grid-cols-2"
        >
          {codes.map((code) => (
            <li key={code} className="rounded-md bg-subtle px-3 py-1.5 select-all">
              {code}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <CopyButton value={text} label={t('security.recovery.title')} />
          <Button size="sm" onClick={() => downloadText('recovery-codes.txt', `${text}\n`)}>
            {t('security.recovery.download')}
          </Button>
          <Button size="sm" variant="primary" onClick={onDone}>
            {t('security.recovery.saved')}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

/** Password + one second factor, required before the second factor can be changed. */
function ReauthForm({
  title,
  description,
  submitLabel,
  danger,
  onSubmit,
  onCancel,
}: {
  title: string;
  description: string;
  submitLabel: string;
  danger?: boolean;
  onSubmit: (input: Reauth) => Promise<ActionResult<unknown>>;
  onCancel: () => void;
}) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    setFieldErrors({});
    const result = await onSubmit({
      password,
      ...(useRecovery ? { recoveryCode: code } : { mfaCode: code }),
    }).finally(() => setPending(false));
    // Secrets never outlive the request, successful or not.
    setPassword('');
    setCode('');
    if (!result.ok) {
      setError(result.error.message);
      setFieldErrors(result.error.fieldErrors ?? {});
    }
  }

  const fieldError = (name: string) => {
    const key = fieldErrors[name];
    return key ? t.dynamic(key, key) : null;
  };

  return (
    <form onSubmit={submit} noValidate aria-label={title} className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="text-sm text-muted">{description}</p>
      </div>
      {error ? <FormError>{error}</FormError> : null}
      <TextField
        label={t('auth.password')}
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={fieldError('password')}
      />
      <TextField
        key={useRecovery ? 'recovery' : 'code'}
        label={useRecovery ? t('auth.recoveryCode') : t('auth.mfaCode')}
        type="text"
        inputMode={useRecovery ? undefined : 'numeric'}
        autoComplete="off"
        spellCheck={false}
        maxLength={useRecovery ? 40 : 14}
        required
        value={code}
        onChange={(e) => setCode(e.target.value)}
        help={useRecovery ? t('auth.recoveryHelp') : t('auth.mfaHelp')}
        error={fieldError('mfaCode') ?? fieldError('recoveryCode')}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={pending}>
          {submitLabel}
        </Button>
        <Button onClick={onCancel} disabled={pending}>
          {t('common.cancel')}
        </Button>
        <button
          type="button"
          onClick={() => {
            setUseRecovery((v) => !v);
            setCode('');
          }}
          className="ms-auto text-sm text-brand hover:underline"
        >
          {useRecovery ? t('auth.useAuthenticator') : t('auth.useRecovery')}
        </button>
      </div>
    </form>
  );
}

/** Two-factor management for the signed-in staff user (enrol, recovery codes, disable). */
export function SecurityPanel({ status }: { status: MfaStatus }) {
  const t = useT();
  const toast = useToast();
  // Local copy: the panel is the only writer, so it reflects each step without waiting for a refetch.
  const [enabled, setEnabled] = useState(status.enabled);
  const [remaining, setRemaining] = useState(status.recoveryCodesRemaining);
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [enrolCode, setEnrolCode] = useState('');
  const [enrolError, setEnrolError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [mode, setMode] = useState<Mode>('idle');

  const start = useServerAction(startMfaSetupAction, toast);
  const enable = useServerAction(enableMfaAction, toast, {
    successMessage: t('security.toasts.enabled'),
  });
  const disable = useServerAction(disableMfaAction, toast, {
    successMessage: t('security.toasts.disabled'),
  });
  const regenerate = useServerAction(regenerateRecoveryCodesAction, toast, {
    successMessage: t('security.toasts.regenerated'),
  });

  async function begin() {
    setSetupError(null);
    const result = await start.run();
    if (result.ok) {
      setSetup(result.data);
      setEnrolCode('');
      setEnrolError(null);
    } else {
      setSetupError(result.error.message);
    }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (enable.pending) return;
    setEnrolError(null);
    const result = await enable.run({ code: enrolCode });
    setEnrolCode('');
    if (result.ok) {
      setEnabled(true);
      setRemaining(result.data.recoveryCodes.length);
      setCodes(result.data.recoveryCodes);
      setSetup(null);
    } else {
      const field = result.error.fieldErrors?.code;
      setEnrolError(field ? t.dynamic(field, field) : result.error.message);
    }
  }

  async function disableMfa(input: Reauth) {
    const result = await disable.run(input);
    if (result.ok) {
      setEnabled(false);
      setRemaining(0);
      setMode('idle');
    }
    return result;
  }

  async function regenerateCodes(input: Reauth) {
    const result = await regenerate.run(input);
    if (result.ok) {
      setRemaining(result.data.recoveryCodes.length);
      setCodes(result.data.recoveryCodes);
      setMode('idle');
    }
    return result;
  }

  return (
    <div className="space-y-6">
      <Card aria-labelledby="mfa-title">
        <CardHeader
          id="mfa-title"
          title={t('security.mfa.title')}
          description={t('security.mfa.description')}
          actions={
            <Badge tone={enabled ? 'success' : 'warning'}>
              {enabled ? t('security.mfa.enabled') : t('security.mfa.disabled')}
            </Badge>
          }
        />
        <CardBody className="space-y-4">
          {enabled ? (
            <>
              <DescriptionList
                columns={1}
                items={[{ label: t('security.mfa.recoveryRemaining'), value: String(remaining) }]}
              />
              {mode === 'idle' ? (
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => setMode('regenerate')}>
                    {t('security.recovery.regenerate')}
                  </Button>
                  <Button variant="danger" onClick={() => setMode('disable')}>
                    {t('security.mfa.disable')}
                  </Button>
                </div>
              ) : null}
              {mode === 'regenerate' ? (
                <ReauthForm
                  title={t('security.recovery.regenerate')}
                  description={t('security.recovery.regenerateDescription')}
                  submitLabel={t('security.recovery.regenerate')}
                  onSubmit={regenerateCodes}
                  onCancel={() => setMode('idle')}
                />
              ) : null}
              {mode === 'disable' ? (
                <ReauthForm
                  title={t('security.mfa.disable')}
                  description={t('security.mfa.disableDescription')}
                  submitLabel={t('security.mfa.disable')}
                  danger
                  onSubmit={disableMfa}
                  onCancel={() => setMode('idle')}
                />
              ) : null}
            </>
          ) : setup ? (
            <form onSubmit={confirm} noValidate className="space-y-4">
              <p className="text-sm">{t('security.setup.instructions')}</p>
              <div className="space-y-3 rounded-lg bg-subtle p-3">
                <CopyField label={t('security.setup.secret')} value={setup.secret} />
                <CopyField label={t('security.setup.uri')} value={setup.otpauthUri} />
                <p className="text-xs text-muted">
                  {t('security.setup.account', {
                    issuer: setup.issuer,
                    account: setup.accountName,
                  })}
                </p>
              </div>
              {enrolError ? <FormError>{enrolError}</FormError> : null}
              <TextField
                label={t('auth.mfaCode')}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                spellCheck={false}
                maxLength={14}
                required
                value={enrolCode}
                onChange={(e) => setEnrolCode(e.target.value)}
                help={t('security.setup.confirmHelp')}
              />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="primary" loading={enable.pending}>
                  {t('security.setup.confirm')}
                </Button>
                <Button onClick={() => setSetup(null)} disabled={enable.pending}>
                  {t('common.cancel')}
                </Button>
              </div>
            </form>
          ) : (
            <>
              {setupError ? <FormError>{setupError}</FormError> : null}
              <div>
                <Button variant="primary" onClick={() => void begin()} loading={start.pending}>
                  {t('security.setup.start')}
                </Button>
              </div>
            </>
          )}
        </CardBody>
      </Card>

      {codes ? <RecoveryCodes codes={codes} onDone={() => setCodes(null)} /> : null}
    </div>
  );
}
