import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import type { Test } from 'supertest';
import { UserRole, UserStatus, type User } from '../../src/generated/prisma/client';
import type { TestApp } from './test-app';

export const DEFAULT_PASSWORD = 'Correct-horse-1';

// Cheap hash for factory users (the app verifies with whatever parameters the hash carries).
const fastHash = (password: string) =>
  argon2.hash(password, { type: argon2.argon2id, memoryCost: 1024, timeCost: 1, parallelism: 1 });

export interface CreateUserOptions {
  email?: string;
  username?: string;
  password?: string;
  displayName?: string;
  role?: UserRole;
  status?: UserStatus;
  suspendedUntil?: Date | null;
  statusReason?: string | null;
  isPrivate?: boolean;
  emailVerified?: boolean;
  deletionScheduledAt?: Date | null;
  bio?: string;
}

export interface TestUser {
  user: User;
  password: string;
}

let counter = 0;

/** Inserts a user (+ profile + settings) directly through Prisma, bypassing the HTTP layer. */
export async function createUser(ctx: TestApp, options: CreateUserOptions = {}): Promise<TestUser> {
  counter += 1;
  const suffix = `${counter}${randomUUID().slice(0, 4)}`;
  const password = options.password ?? DEFAULT_PASSWORD;
  const username = (options.username ?? `user${suffix}`).toLowerCase();
  const user = await ctx.prisma.user.create({
    data: {
      email: (options.email ?? `${username}@example.test`).toLowerCase(),
      username,
      passwordHash: await fastHash(password),
      role: options.role ?? UserRole.USER,
      status: options.status ?? UserStatus.ACTIVE,
      suspendedUntil: options.suspendedUntil ?? null,
      statusReason: options.statusReason ?? null,
      isPrivate: options.isPrivate ?? false,
      emailVerifiedAt: options.emailVerified === false ? null : new Date(),
      deletionRequestedAt: options.deletionScheduledAt ? new Date() : null,
      deletionScheduledAt: options.deletionScheduledAt ?? null,
      profile: {
        create: { displayName: options.displayName ?? `User ${suffix}`, bio: options.bio },
      },
      settings: { create: {} },
    },
  });
  return { user, password };
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

/** Existing factors from before enrollment required a verified e-mail. */
export async function seedLegacyFactors(ctx: TestApp, userId: string) {
  await ctx.prisma.user.update({
    where: { id: userId },
    data: {
      mfaEnabled: true,
      mfa: { create: { secretEncrypted: 'legacy', enabledAt: new Date() } },
      mfaRecoveryCodes: { create: { codeHash: randomUUID() } },
      phoneEncrypted: 'legacy',
      phoneHash: randomUUID(),
      phoneVerifiedAt: new Date(),
      phoneVerifications: {
        create: {
          phoneEncrypted: 'pending',
          phoneHash: randomUUID(),
          codeHash: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      },
    },
  });
}

export async function expectFactorsCleared(ctx: TestApp, userId: string) {
  const row = await ctx.prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: { mfa: true, mfaRecoveryCodes: true, phoneVerifications: true },
  });
  expect(row).toMatchObject({
    mfaEnabled: false,
    mfa: null,
    mfaRecoveryCodes: [],
    phoneEncrypted: null,
    phoneHash: null,
    phoneVerifiedAt: null,
    phoneVerifications: [],
  });
}

/** Logs in through the real endpoint and returns the token pair. */
export async function login(
  ctx: TestApp,
  identifier: string,
  password = DEFAULT_PASSWORD,
): Promise<Tokens & { body: Record<string, unknown> }> {
  const res = await ctx.http.post('/api/v1/auth/login').send({ identifier, password }).expect(200);
  const tokens = res.body.tokens as Tokens;
  return { ...tokens, body: res.body as Record<string, unknown> };
}

/** Creates a user and logs them in: `{ user, password, accessToken, refreshToken }`. */
export async function createLoggedInUser(
  ctx: TestApp,
  options: CreateUserOptions = {},
): Promise<TestUser & Tokens> {
  const created = await createUser(ctx, options);
  const tokens = await login(ctx, created.user.email, created.password);
  return { ...created, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
}

export const bearer = (accessToken: string): [string, string] => [
  'Authorization',
  `Bearer ${accessToken}`,
];

/** `auth(ctx.http.get('/api/v1/me'), token)` */
export function auth<T extends Test>(req: T, accessToken: string): T {
  return req.set(...bearer(accessToken));
}
