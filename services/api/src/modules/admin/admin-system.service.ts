import { Injectable } from '@nestjs/common';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { AuditService } from '../../common/audit';
import { ApiException } from '../../common/errors';
import { adminPageArgs, toAdminPage } from '../../common/pagination';
import { UserMiniPresenter } from '../../common/presenters';
import {
  AppSettingsService,
  SETTING_DEFINITIONS,
  findSettingDefinition,
} from '../../common/settings';
import type { Actor, ClientInfo } from '../moderation/enforcement.service';
import type { AuditLogQueryDto } from './dto/admin-system.dto';

/** Audit trail reads and runtime settings. */
@Injectable()
export class AdminSystemService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly users: UserMiniPresenter,
    private readonly settings: AppSettingsService,
  ) {}

  /** Moderators only see their own trail; ADMIN+ see everything. */
  async auditLogs(actor: Actor, query: AuditLogQueryDto) {
    const ownOnly = actor.role === UserRole.MODERATOR;
    if (ownOnly && query.actorId && query.actorId !== actor.id) {
      throw ApiException.forbidden('Moderators can only read their own audit entries');
    }
    const actorId = ownOnly ? actor.id : query.actorId;
    const where: Prisma.AuditLogWhereInput = {
      ...(actorId ? { actorId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: query.from } : {}),
              ...(query.to ? { lte: query.to } : {}),
            },
          }
        : {}),
    };
    const { skip, take, page, pageSize } = adminPageArgs(query);
    const dir = query.order ?? 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: dir }, { id: dir }],
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    const minis = await this.users.byIds(rows.map((r) => r.actorId));
    return toAdminPage(
      rows.map((r) => ({
        id: r.id,
        actor: r.actorId ? (minis.get(r.actorId) ?? null) : null,
        actorRole: r.actorRole,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        metadata: r.metadata ?? {},
        ipAddress: r.ipAddress,
        userAgent: r.userAgent,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    );
  }

  private async views() {
    const [values, rows] = await Promise.all([
      this.settings.getAll(),
      this.prisma.appSetting.findMany(),
    ]);
    const stored = new Map(rows.map((r) => [r.key, r]));
    const minis = await this.users.byIds(rows.map((r) => r.updatedById));
    return SETTING_DEFINITIONS.map((def) => {
      const row = stored.get(def.key);
      return {
        key: def.key,
        value: values[def.key],
        updatedAt: row?.updatedAt.toISOString() ?? null,
        updatedBy: row?.updatedById ? (minis.get(row.updatedById) ?? null) : null,
      };
    });
  }

  listSettings() {
    return this.views();
  }

  async updateSetting(actor: Actor, key: string, value: unknown, client: ClientInfo) {
    if (!findSettingDefinition(key)) throw ApiException.notFound(`Unknown setting "${key}"`);
    const before = (await this.settings.getAll())[key];
    const stored = await this.settings.set(key, value, actor.id);
    await this.audit.log({
      actorId: actor.id,
      actorRole: actor.role,
      action: 'admin.setting.update',
      entityType: 'setting',
      entityId: key,
      metadata: { before, after: stored },
      ip: client.ip,
      userAgent: client.userAgent,
    });
    return (await this.views()).find((s) => s.key === key);
  }
}
