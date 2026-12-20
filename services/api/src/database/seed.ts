import * as argon2 from 'argon2';
import { parseConfig, type AppConfig } from '../config';
import { Prisma, UserRole, UserStatus, type PrismaClient } from '../generated/prisma/client';
import { SETTING_DEFINITIONS } from '../common/settings/setting-definitions';
import { validatePasswordPolicy } from '../common/validation/password-policy';

export interface SeedCategory {
  slug: string;
  name: string;
  nameAr: string;
  descriptionAr?: string;
  iconKey: string;
}

/** Generic starter categories (an admin can edit / hide / extend them later). */
export const SEED_CATEGORIES: readonly SeedCategory[] = [
  { slug: 'education', name: 'Education', nameAr: 'التعليم', iconKey: 'school' },
  { slug: 'technology', name: 'Technology', nameAr: 'التقنية', iconKey: 'memory' },
  { slug: 'design', name: 'Design', nameAr: 'التصميم', iconKey: 'palette' },
  { slug: 'art-creativity', name: 'Art & Creativity', nameAr: 'الفن والإبداع', iconKey: 'brush' },
  { slug: 'business', name: 'Business', nameAr: 'الأعمال', iconKey: 'work' },
  { slug: 'lifestyle', name: 'Lifestyle', nameAr: 'أسلوب الحياة', iconKey: 'spa' },
  {
    slug: 'fitness-wellbeing',
    name: 'Fitness & Wellbeing',
    nameAr: 'اللياقة والعافية',
    iconKey: 'fitness_center',
  },
  { slug: 'food', name: 'Food', nameAr: 'الطعام', iconKey: 'restaurant' },
  { slug: 'travel', name: 'Travel', nameAr: 'السفر', iconKey: 'flight' },
  { slug: 'music', name: 'Music', nameAr: 'الموسيقى', iconKey: 'music_note' },
  { slug: 'gaming', name: 'Gaming', nameAr: 'الألعاب', iconKey: 'sports_esports' },
  { slug: 'comedy', name: 'Comedy', nameAr: 'الكوميديا', iconKey: 'theater_comedy' },
  {
    slug: 'news-society',
    name: 'News & Society',
    nameAr: 'الأخبار والمجتمع',
    iconKey: 'newspaper',
  },
  { slug: 'other', name: 'Other', nameAr: 'أخرى', iconKey: 'category' },
];

/** Used for the optional seeded admin outside production when no password is supplied. */
export const DEV_SEED_ADMIN_PASSWORD = 'NovaAdmin-dev-1';
const PLACEHOLDER_PASSWORD =
  /^(change[-_ ]?me|changeme|password|admin|secret|todo|placeholder|example)/i;

export interface SeedOptions {
  /** Environment to read `SEED_*` from (defaults to `process.env`). */
  env?: NodeJS.ProcessEnv;
  config?: AppConfig;
  log?: (message: string) => void;
}

export interface SeedResult {
  categories: number;
  settings: number;
  admin: 'created' | 'exists' | 'skipped';
}

/**
 * Idempotent seed: creates what is missing and never overwrites values that were edited since
 * (categories, settings, the admin account). Safe to run on every deployment.
 */
export async function runSeed(
  prisma: PrismaClient,
  options: SeedOptions = {},
): Promise<SeedResult> {
  const env = options.env ?? process.env;
  const log = options.log ?? (() => undefined);

  // Validate the admin inputs first so a refused seed changes nothing (and fails with a clear message).
  const admin = resolveAdmin(env);
  const config = options.config ?? parseConfig(env);

  const categoriesBefore = await prisma.category.count();
  for (const [index, category] of SEED_CATEGORIES.entries()) {
    await prisma.category.upsert({
      where: { slug: category.slug },
      update: {},
      create: {
        slug: category.slug,
        name: category.name,
        iconKey: category.iconKey,
        sortOrder: (index + 1) * 10,
        translations: { ar: { name: category.nameAr } } satisfies Prisma.InputJsonValue,
      },
    });
  }
  const categories = (await prisma.category.count()) - categoriesBefore;
  log(`categories: ${categories} created, ${SEED_CATEGORIES.length - categories} already present`);

  const settings = await prisma.appSetting.createMany({
    data: SETTING_DEFINITIONS.map((definition) => ({
      key: definition.key,
      value: definition.defaultValue(config) as Prisma.InputJsonValue,
    })),
    skipDuplicates: true,
  });
  log(`app settings: ${settings.count} created`);

  const adminResult = admin ? await seedAdmin(prisma, admin, config, log) : 'skipped';
  return { categories, settings: settings.count, admin: adminResult };
}

interface AdminSeed {
  email: string;
  username: string;
  password: string;
  displayName: string;
}

function resolveAdmin(env: NodeJS.ProcessEnv): AdminSeed | null {
  const email = env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('SEED_ADMIN_EMAIL is not a valid e-mail address');
  }
  const supplied = env.SEED_ADMIN_PASSWORD;
  const production = env.NODE_ENV === 'production';
  if (production) {
    if (!supplied || supplied === DEV_SEED_ADMIN_PASSWORD || PLACEHOLDER_PASSWORD.test(supplied)) {
      throw new Error(
        'Refusing to seed an admin account in production without a strong, non-default SEED_ADMIN_PASSWORD',
      );
    }
    if (supplied.length < 12) {
      throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters in production');
    }
  }
  const password = supplied || DEV_SEED_ADMIN_PASSWORD;
  const issues = validatePasswordPolicy(password, { email });
  if (issues.length > 0) {
    throw new Error(`SEED_ADMIN_PASSWORD is invalid: ${issues.map((i) => i.message).join('; ')}`);
  }
  const username = (env.SEED_ADMIN_USERNAME?.trim().toLowerCase() || 'admin').replace(
    /[^a-z0-9._]/g,
    '_',
  );
  return {
    email,
    username,
    password,
    displayName: env.SEED_ADMIN_NAME?.trim() || 'Administrator',
  };
}

async function seedAdmin(
  prisma: PrismaClient,
  admin: AdminSeed,
  config: AppConfig,
  log: (message: string) => void,
): Promise<'created' | 'exists'> {
  const existing = await prisma.user.findUnique({
    where: { email: admin.email },
    select: { id: true },
  });
  if (existing) {
    log(`admin ${admin.email}: already exists (left unchanged)`);
    return 'exists';
  }
  const taken = await prisma.user.findUnique({
    where: { username: admin.username },
    select: { id: true },
  });
  const username = taken ? `${admin.username}.${Date.now().toString(36)}` : admin.username;
  const { memoryCost, timeCost, parallelism } = config.auth.argon2;
  const passwordHash = await argon2.hash(admin.password, {
    type: argon2.argon2id,
    memoryCost,
    timeCost,
    parallelism,
  });
  await prisma.user.create({
    data: {
      email: admin.email,
      username,
      passwordHash,
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
      emailVerifiedAt: new Date(),
      profile: { create: { displayName: admin.displayName } },
      settings: { create: {} },
    },
  });
  log(
    `admin ${admin.email}: created as SUPER_ADMIN${config.isProduction ? '' : ' (development password)'}`,
  );
  return 'created';
}
