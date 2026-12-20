import type { Metadata } from 'next';
import { Permission, hasPermission } from '@nova/shared-contracts';
import { SettingRow, type SettingRowData } from '@/components/system/setting-row';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { JsonViewer } from '@/components/ui/json-viewer';
import { PageHeader } from '@/components/ui/page-header';
import { load } from '@/lib/api/server';
import { requirePermission } from '@/lib/auth/guards';
import { SETTING_DEFINITIONS, type SettingGroup } from '@/lib/settings/definitions';
import { getTranslator } from '@/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslator())('settings.title') };
}

const GROUPS: SettingGroup[] = ['flags', 'limits', 'app'];

export default async function SettingsPage() {
  const session = await requirePermission(Permission.SETTINGS_READ);
  const canWrite = hasPermission(session.user.role, Permission.SETTINGS_WRITE);
  const t = await getTranslator();
  const result = await load((api) => api.settings.list());

  return (
    <>
      <PageHeader title={t('settings.title')} description={t('settings.subtitle')} />
      {!canWrite ? (
        <p
          role="note"
          className="mb-6 rounded-md border border-line bg-subtle px-3 py-2 text-sm text-muted"
        >
          {t('settings.readOnly')}
        </p>
      ) : null}
      {!result.ok ? (
        <ErrorState error={result.error} title={t('errors.loadFailed')} />
      ) : result.data.length === 0 ? (
        <EmptyState
          title={t('settings.empty.title')}
          description={t('settings.empty.description')}
        />
      ) : (
        <div className="space-y-6">
          {GROUPS.map((group) => {
            const defs = SETTING_DEFINITIONS.filter((d) => d.group === group);
            const rows: SettingRowData[] = defs.map((def) => {
              const found = result.data.find((s) => s.key === def.key);
              return {
                def,
                value: found ? found.value : undefined,
                updatedAt: found?.updatedAt ?? null,
                updatedBy: found?.updatedBy?.username ?? null,
              };
            });
            return (
              <Card key={group} aria-labelledby={`settings-${group}`}>
                <CardHeader id={`settings-${group}`} title={t(`settings.groups.${group}`)} />
                <CardBody>
                  <ul className="divide-y divide-line">
                    {rows.map((row) => (
                      <SettingRow key={row.def.key} data={row} canWrite={canWrite} />
                    ))}
                  </ul>
                </CardBody>
              </Card>
            );
          })}
          <OtherSettings
            items={result.data.filter((s) => !SETTING_DEFINITIONS.some((d) => d.key === s.key))}
            title={t('settings.otherSettings')}
          />
        </div>
      )}
    </>
  );
}

function OtherSettings({
  items,
  title,
}: {
  items: Array<{ key: string; value: unknown }>;
  title: string;
}) {
  if (items.length === 0) return null;
  return (
    <Card aria-labelledby="settings-other">
      <CardHeader id="settings-other" title={title} />
      <CardBody>
        <JsonViewer data={Object.fromEntries(items.map((s) => [s.key, s.value]))} />
      </CardBody>
    </Card>
  );
}
