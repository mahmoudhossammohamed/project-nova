import type { Metadata } from 'next';
import { SecurityPanel } from '@/components/account/security-panel';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { load } from '@/lib/api/server';
import { requireSession } from '@/lib/auth/guards';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('security.title') };
}

/**
 * Account security of the signed-in staff user. Open to every staff role (no permission needed) so a
 * user the API sends here with `MFA_ENROLLMENT_REQUIRED` can always complete enrolment.
 */
export default async function AccountSecurityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSession();
  const [t, sp] = await Promise.all([getTranslator(), searchParams]);
  const reason = Array.isArray(sp.reason) ? sp.reason[0] : sp.reason;
  const result = await load((api) => api.mfa.status());

  return (
    <>
      <PageHeader title={t('security.title')} description={t('security.subtitle')} />
      {reason === 'mfa-required' && !(result.ok && result.data.enabled) ? (
        <p
          role="status"
          className="mb-6 rounded-md border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-warn"
        >
          {t('security.enrollmentRequired')}
        </p>
      ) : null}
      {result.ok ? (
        <SecurityPanel status={result.data} />
      ) : (
        <ErrorState error={result.error} title={t('errors.loadFailed')} />
      )}
    </>
  );
}
