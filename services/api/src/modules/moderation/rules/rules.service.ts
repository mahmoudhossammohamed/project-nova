import { Injectable } from '@nestjs/common';
import { Prisma, type ModerationRule } from '../../../generated/prisma/client';
import { PrismaService } from '../../../database';
import { AuditService } from '../../../common/audit';
import { ApiException } from '../../../common/errors';
import { adminPageArgs, resolveSort, toAdminPage } from '../../../common/pagination';
import { UserMiniPresenter } from '../../../common/presenters';
import type { Actor, ClientInfo } from '../enforcement.service';
import type { CreateRuleDto, RuleListQueryDto, UpdateRuleDto } from '../dto/rules.dto';
import { normalizeDomain, parseList, type EngineRule } from './rules-engine';
import { checkRegexSafety } from './safe-regex';

const CACHE_TTL_MS = 15_000;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;
const SORTS = ['name', 'severity', 'createdAt', 'updatedAt'] as const;

/** Validates the pattern of a rule for its type (throws `400` with `details[pattern]`). */
export function assertRulePattern(type: string, pattern: string): void {
  const fail = (message: string) =>
    ApiException.validation([{ field: 'pattern', message }], 'Invalid rule pattern');
  if (type === 'REGEX') {
    const safety = checkRegexSafety(pattern);
    if (!safety.safe) throw fail(safety.reason ?? 'Unsafe regular expression');
  } else if (type === 'LINK_DOMAIN') {
    const domains = parseList(pattern).map(normalizeDomain);
    if (domains.length === 0 || !domains.every((d) => DOMAIN_RE.test(d))) {
      throw fail('Expected one or more domains such as "bad.example"');
    }
  } else if (parseList(pattern).length === 0) {
    throw fail('Expected at least one keyword');
  }
}

/** Rule CRUD (permission `moderation:rules`) plus a short in-memory cache of the active rules. */
@Injectable()
export class RulesService {
  private cache: { at: number; rules: EngineRule[] } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly users: UserMiniPresenter,
  ) {}

  /** Active rules (cached ≤ 15 s per process; CRUD clears the local cache immediately). */
  async activeRules(): Promise<EngineRule[]> {
    if (this.cache && Date.now() - this.cache.at < CACHE_TTL_MS) return this.cache.rules;
    const rows = await this.prisma.moderationRule.findMany({
      where: { isActive: true },
      orderBy: [{ severity: 'desc' }, { id: 'asc' }],
    });
    const rules = rows.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      pattern: r.pattern,
      appliesTo: r.appliesTo,
      action: r.action,
      severity: r.severity,
    }));
    this.cache = { at: Date.now(), rules };
    return rules;
  }

  clearCache(): void {
    this.cache = null;
  }

  private async view(
    rule: ModerationRule,
    minis?: Awaited<ReturnType<UserMiniPresenter['byIds']>>,
  ) {
    const map = minis ?? (await this.users.byIds([rule.createdById]));
    return {
      id: rule.id,
      name: rule.name,
      type: rule.type,
      pattern: rule.pattern,
      appliesTo: rule.appliesTo,
      action: rule.action,
      severity: rule.severity,
      isActive: rule.isActive,
      createdBy: rule.createdById ? (map.get(rule.createdById) ?? null) : null,
      createdAt: rule.createdAt.toISOString(),
      updatedAt: rule.updatedAt.toISOString(),
    };
  }

  async list(query: RuleListQueryDto) {
    const where: Prisma.ModerationRuleWhereInput = {
      ...(query.type ? { type: query.type } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}),
    };
    const { skip, take, page, pageSize } = adminPageArgs(query);
    const [rows, total] = await Promise.all([
      this.prisma.moderationRule.findMany({
        where,
        skip,
        take,
        orderBy: resolveSort(query.sort, query.order, SORTS, 'createdAt'),
      }),
      this.prisma.moderationRule.count({ where }),
    ]);
    const minis = await this.users.byIds(rows.map((r) => r.createdById));
    return toAdminPage(
      await Promise.all(rows.map((r) => this.view(r, minis))),
      total,
      page,
      pageSize,
    );
  }

  async create(actor: Actor, dto: CreateRuleDto, client: ClientInfo) {
    assertRulePattern(dto.type, dto.pattern);
    const rule = await this.prisma.$transaction(async (tx) => {
      const created = await tx.moderationRule.create({
        data: {
          name: dto.name,
          type: dto.type,
          pattern: dto.pattern,
          appliesTo: dto.appliesTo,
          action: dto.action,
          severity: dto.severity,
          isActive: dto.isActive ?? true,
          createdById: actor.id,
        },
      });
      await this.audit.logWithin(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.moderation_rule.create',
        entityType: 'moderation_rule',
        entityId: created.id,
        metadata: { name: created.name, type: created.type, action: created.action },
        ip: client.ip,
        userAgent: client.userAgent,
      });
      return created;
    });
    this.clearCache();
    return this.view(rule);
  }

  async update(actor: Actor, id: string, dto: UpdateRuleDto, client: ClientInfo) {
    const current = await this.prisma.moderationRule.findUnique({ where: { id } });
    if (!current) throw ApiException.notFound('Rule not found');
    assertRulePattern(dto.type ?? current.type, dto.pattern ?? current.pattern);
    const rule = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.moderationRule.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.type !== undefined ? { type: dto.type } : {}),
          ...(dto.pattern !== undefined ? { pattern: dto.pattern } : {}),
          ...(dto.appliesTo !== undefined ? { appliesTo: dto.appliesTo } : {}),
          ...(dto.action !== undefined ? { action: dto.action } : {}),
          ...(dto.severity !== undefined ? { severity: dto.severity } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
      await this.audit.logWithin(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.moderation_rule.update',
        entityType: 'moderation_rule',
        entityId: id,
        metadata: { fields: Object.keys(dto) },
        ip: client.ip,
        userAgent: client.userAgent,
      });
      return updated;
    });
    this.clearCache();
    return this.view(rule);
  }

  async remove(actor: Actor, id: string, client: ClientInfo): Promise<void> {
    const current = await this.prisma.moderationRule.findUnique({ where: { id } });
    if (!current) throw ApiException.notFound('Rule not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.moderationRule.delete({ where: { id } });
      await this.audit.logWithin(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.moderation_rule.delete',
        entityType: 'moderation_rule',
        entityId: id,
        metadata: { name: current.name },
        ip: client.ip,
        userAgent: client.userAgent,
      });
    });
    this.clearCache();
  }
}
