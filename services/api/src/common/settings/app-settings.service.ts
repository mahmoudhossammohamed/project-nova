import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { AppConfigService } from '../../config';
import { PrismaService } from '../../database';
import { ApiException } from '../errors/api-exception';
import { CacheService } from '../redis/cache.service';
import { findSettingDefinition, SETTING_DEFINITIONS } from './setting-definitions';
import { validateSettingValue } from './setting-validation';

export type SettingValue = boolean | number | string;

const CACHE_KEY = 'app-settings:all';
const CACHE_TTL_SECONDS = 60;

/**
 * DB-backed feature flags and limits (`app_settings`) with defaults, a short Redis cache and explicit
 * invalidation on writes (shared by every API instance).
 *
 * ```ts
 * if (!(await settings.getBoolean(APP_SETTING_KEYS.REGISTRATION_OPEN))) throw …;
 * ```
 */
@Injectable()
export class AppSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly config: AppConfigService,
  ) {}

  /** All known settings merged with their defaults. */
  async getAll(): Promise<Record<string, SettingValue>> {
    const stored = await this.cache.remember<Record<string, unknown>>(
      CACHE_KEY,
      CACHE_TTL_SECONDS,
      async () => {
        const rows = await this.prisma.appSetting.findMany();
        return Object.fromEntries(rows.map((r) => [r.key, r.value]));
      },
    );
    const result: Record<string, SettingValue> = {};
    for (const def of SETTING_DEFINITIONS) {
      const value = stored[def.key];
      result[def.key] = isValid(def.type, value)
        ? (value as SettingValue)
        : def.defaultValue(this.config);
    }
    return result;
  }

  async get(key: string): Promise<SettingValue> {
    const all = await this.getAll();
    const value = all[key];
    if (value === undefined) throw new Error(`Unknown app setting "${key}"`);
    return value;
  }

  async getBoolean(key: string): Promise<boolean> {
    return (await this.get(key)) === true;
  }

  async getNumber(key: string): Promise<number> {
    return Number(await this.get(key));
  }

  async getString(key: string): Promise<string> {
    return String(await this.get(key));
  }

  /** Validates and stores a setting (admin writes). Unknown keys → 404 NOT_FOUND. */
  async set(key: string, value: unknown, updatedById: string | null): Promise<SettingValue> {
    const definition = findSettingDefinition(key);
    if (!definition) throw ApiException.notFound(`Unknown setting "${key}"`);
    const normalised = validateSettingValue(definition, value);
    await this.prisma.appSetting.upsert({
      where: { key },
      create: { key, value: normalised as Prisma.InputJsonValue, updatedById },
      update: { value: normalised as Prisma.InputJsonValue, updatedById },
    });
    await this.invalidate();
    return normalised;
  }

  async invalidate(): Promise<void> {
    await this.cache.del(CACHE_KEY);
  }
}

function isValid(type: string, value: unknown): boolean {
  return value !== undefined && value !== null && typeof value === type;
}
