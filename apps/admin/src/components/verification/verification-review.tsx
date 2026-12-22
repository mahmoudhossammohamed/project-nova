'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { approveVerificationAction, rejectVerificationAction } from '@/actions/moderation';
import { useServerAction } from '@/components/hooks/use-server-action';
import { Badge, StatusPill } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateTime } from '@/components/ui/datetime';
import { DescriptionList } from '@/components/ui/description-list';
import { Dialog } from '@/components/ui/dialog';
import { FormError, TextAreaField } from '@/components/ui/form';
import { useToast } from '@/components/ui/toast';
import { UserCell } from '@/components/ui/user-cell';
import type { VerificationRequestView } from '@/lib/api/schemas';
import { safeHttpUrl } from '@/lib/safe-url';
import { useT } from '@/i18n/client';

/** Opens the full request (submitted info + signed document links) and lets a reviewer approve or reject it. */
export function VerificationReview({
  request,
  canReview,
}: {
  request: VerificationRequestView;
  canReview: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const approve = useServerAction(approveVerificationAction, toast, {
    successMessage: t('verification.toasts.approved'),
  });
  const reject = useServerAction(rejectVerificationAction, toast, {
    successMessage: t('verification.toasts.rejected'),
  });
  const pending = approve.pending || reject.pending;
  const isPending = request.status === 'PENDING';
  const info = request.submittedInfo;

  const show = () => {
    setNote('');
    setNoteError(null);
    setFormError(null);
    setOpen(true);
  };

  async function decide(kind: 'approve' | 'reject') {
    if (pending) return;
    setFormError(null);
    if (kind === 'reject' && note.trim().length < 3) {
      setNoteError(t('validation.noteMin'));
      return;
    }
    setNoteError(null);
    const result =
      kind === 'approve'
        ? await approve.run({ id: request.id, ...(note.trim() ? { note } : {}) })
        : await reject.run({ id: request.id, note });
    if (result.ok) setOpen(false);
    else {
      setNoteError(result.error.fieldErrors?.note ?? null);
      setFormError(
        result.error.code === 'INSUFFICIENT_PERMISSIONS'
          ? t('verification.errors.selfReview')
          : result.error.message,
      );
    }
  }

  return (
    <>
      <Button size="sm" variant={isPending && canReview ? 'primary' : 'secondary'} onClick={show}>
        {t('verification.actions.review')}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t('verification.dialogs.title')}
        size="lg"
        locked={pending}
        footer={
          isPending && canReview ? (
            <>
              <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="danger"
                loading={reject.pending}
                disabled={approve.pending}
                onClick={() => void decide('reject')}
              >
                {t('verification.actions.reject')}
              </Button>
              <Button
                variant="primary"
                loading={approve.pending}
                disabled={reject.pending}
                onClick={() => void decide('approve')}
              >
                {t('verification.actions.approve')}
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t('common.close')}
            </Button>
          )
        }
      >
        <div className="space-y-5">
          {formError ? <FormError>{formError}</FormError> : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <UserCell user={request.user} link={false} />
            <div className="flex items-center gap-2">
              {request.isAppeal ? <Badge tone="brand">{t('verification.appeal')}</Badge> : null}
              <StatusPill kind="verificationStatus" value={request.status} />
              <span className="text-xs text-muted">
                <DateTime value={request.createdAt} />
              </span>
            </div>
          </div>
          <Link
            href={`/users/${encodeURIComponent(request.user.id)}`}
            className="inline-block text-sm text-brand hover:underline"
          >
            {t('verification.dialogs.openUser')}
          </Link>

          {request.isAppeal ? (
            <section
              aria-labelledby={`${formId}-appeal`}
              className="space-y-1 rounded-lg border border-brand/30 bg-brand-soft p-3 text-sm"
            >
              <h3 id={`${formId}-appeal`} className="font-semibold text-brand">
                {t('verification.dialogs.appealStatement')}
              </h3>
              <p className="text-xs text-muted">{t('verification.dialogs.appealNotice')}</p>
              {request.appealStatement ? (
                <p className="break-words whitespace-pre-wrap">{request.appealStatement}</p>
              ) : null}
            </section>
          ) : null}

          <section aria-labelledby={`${formId}-info`} className="space-y-3">
            <h3 id={`${formId}-info`} className="text-sm font-semibold">
              {t('verification.dialogs.submittedInfo')}
            </h3>
            <DescriptionList
              columns={1}
              items={[
                { label: t('verification.columns.category'), value: request.category },
                { label: t('verification.dialogs.fullName'), value: info.fullName },
                {
                  label: t('verification.dialogs.statement'),
                  value: info.statement ? (
                    <span className="whitespace-pre-wrap">{info.statement}</span>
                  ) : null,
                },
                ...(request.expiresAt
                  ? [
                      {
                        label: t('verification.dialogs.expiresAt'),
                        value: <DateTime value={request.expiresAt} dateOnly />,
                      },
                    ]
                  : []),
                {
                  label: t('verification.dialogs.links'),
                  value:
                    info.links.length > 0 ? (
                      <ul className="space-y-1">
                        {info.links.map((raw) => {
                          const href = safeHttpUrl(raw);
                          return (
                            <li key={raw} className="break-all">
                              {href ? (
                                <a
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer nofollow"
                                  className="text-brand hover:underline"
                                >
                                  {raw}
                                </a>
                              ) : (
                                <span>{raw}</span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    ) : null,
                },
              ]}
            />
          </section>

          <section aria-labelledby={`${formId}-docs`} className="space-y-2">
            <h3 id={`${formId}-docs`} className="text-sm font-semibold">
              {t('verification.dialogs.documents')}
            </h3>
            {info.documents.length === 0 ? (
              request.evidencePurgedAt ? (
                <div className="space-y-1 text-sm text-muted">
                  <p>{t('verification.dialogs.evidencePurged')}</p>
                  <p className="text-xs">
                    {t('verification.dialogs.evidencePurgedAt')}{' '}
                    <DateTime value={request.evidencePurgedAt} />
                  </p>
                </div>
              ) : (
                <p className="text-sm text-muted">{t('verification.dialogs.noDocuments')}</p>
              )
            ) : (
              <>
                <ul className="space-y-1.5">
                  {info.documents.map((doc, index) => {
                    const href = safeHttpUrl(doc.url);
                    const name =
                      doc.name || t('verification.dialogs.documentFallback', { n: index + 1 });
                    return (
                      <li key={`${doc.url}-${index}`} className="text-sm">
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-brand hover:underline"
                            aria-label={t('verification.dialogs.openDocument', { name })}
                          >
                            {name}
                          </a>
                        ) : (
                          <span>{name}</span>
                        )}
                        {doc.mimeType ? (
                          <span className="ms-2 text-xs text-muted">{doc.mimeType}</span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                <p className="text-xs text-muted">{t('verification.dialogs.documentHint')}</p>
              </>
            )}
          </section>

          {request.reviewer || request.reviewNote ? (
            <section className="space-y-1 rounded-lg bg-subtle p-3 text-sm">
              {request.reviewer ? (
                <p className="text-xs text-muted">
                  {t('verification.dialogs.reviewedBy', { name: `@${request.reviewer.username}` })}
                </p>
              ) : null}
              {request.reviewNote ? (
                <p className="break-words whitespace-pre-wrap">{request.reviewNote}</p>
              ) : null}
            </section>
          ) : null}

          {isPending && canReview ? (
            <TextAreaField
              label={t('verification.dialogs.note')}
              help={t('verification.dialogs.rejectNoteHelp')}
              value={note}
              maxLength={1000}
              error={noteError ?? undefined}
              onChange={(e) => setNote(e.target.value)}
            />
          ) : null}
        </div>
      </Dialog>
    </>
  );
}
