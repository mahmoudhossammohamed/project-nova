import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Permission } from '@nova/shared-contracts';
import { ChartSkeleton, PanelSkeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/ui/page-header';
import { RangeSelect } from '@/components/ui/range-select';
import { requirePermission } from '@/lib/auth/guards';
import { parseRange } from '@/lib/date-range';
import type { SearchParams } from '@/lib/table/params';
import { getTranslator } from '@/i18n/server';
import {
  ContentSection,
  GrowthSection,
  ModerationSection,
  ProcessingSection,
  RetentionSection,
  StorageSection,
} from './analytics-sections';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('analytics.title') };
}

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requirePermission(Permission.ANALYTICS_READ);
  const t = await getTranslator();
  const range = parseRange(await searchParams);
  const loading = t('common.loading');
  const charts = (
    <div className="grid gap-6 xl:grid-cols-2">
      <ChartSkeleton label={loading} />
      <ChartSkeleton label={loading} />
    </div>
  );

  return (
    <>
      <PageHeader
        title={t('analytics.title')}
        description={t('analytics.subtitle')}
        actions={<RangeSelect value={range.days} />}
      />
      <div className="space-y-10">
        <Suspense key={`growth-${range.days}`} fallback={charts}>
          <GrowthSection range={range} />
        </Suspense>
        <Suspense key={`content-${range.days}`} fallback={charts}>
          <ContentSection range={range} />
        </Suspense>
        <Suspense fallback={<PanelSkeleton label={loading} />}>
          <RetentionSection />
        </Suspense>
        <Suspense key={`moderation-${range.days}`} fallback={charts}>
          <ModerationSection range={range} />
        </Suspense>
        <Suspense fallback={<PanelSkeleton label={loading} />}>
          <StorageSection />
        </Suspense>
        <Suspense fallback={<PanelSkeleton label={loading} />}>
          <ProcessingSection />
        </Suspense>
      </div>
    </>
  );
}
