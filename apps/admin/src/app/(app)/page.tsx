import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { Permission, hasPermission } from '@nova/shared-contracts';
import { ChartSkeleton, CardGridSkeleton, PanelSkeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/ui/page-header';
import { RangeSelect } from '@/components/ui/range-select';
import { requireSession } from '@/lib/auth/guards';
import { firstAllowedHref } from '@/lib/nav/nav-config';
import { parseRange } from '@/lib/date-range';
import { getTranslator } from '@/i18n/server';
import type { SearchParams } from '@/lib/table/params';
import { AttentionSection, EngagementCharts, OverviewStats } from './dashboard-sections';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('dashboard.title') };
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const session = await requireSession();
  // Roles without analytics (e.g. support) land on the first area they may use instead of an error.
  if (!hasPermission(session.user.role, Permission.ANALYTICS_READ)) {
    redirect(firstAllowedHref(session.user.role) ?? '/no-access');
  }
  const t = await getTranslator();
  const range = parseRange(await searchParams);
  const loading = t('common.loading');

  return (
    <>
      <PageHeader
        title={t('dashboard.title')}
        description={t('dashboard.subtitle')}
        actions={<RangeSelect value={range.days} />}
      />
      <Suspense fallback={<CardGridSkeleton count={17} label={loading} />}>
        <OverviewStats />
      </Suspense>
      <div className="mt-8 grid gap-6 xl:grid-cols-2">
        <Suspense
          key={`charts-${range.days}`}
          fallback={
            <>
              <ChartSkeleton label={loading} />
              <ChartSkeleton label={loading} />
            </>
          }
        >
          <EngagementCharts range={range} />
        </Suspense>
      </div>
      <Suspense
        fallback={
          <div className="mt-8">
            <PanelSkeleton label={loading} />
          </div>
        }
      >
        <AttentionSection />
      </Suspense>
    </>
  );
}
