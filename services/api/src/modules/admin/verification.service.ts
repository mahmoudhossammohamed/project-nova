import { Injectable } from '@nestjs/common';
import { Prisma, type VerificationRequest } from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { AuditService } from '../../common/audit';
import { ApiException } from '../../common/errors';
import { MediaUrlService } from '../../common/media/media-url.service';
import { adminPageArgs, resolveSort, toAdminPage } from '../../common/pagination';
import { UserMiniPresenter } from '../../common/presenters';
import { MediaAssetsService } from '../media/media-assets.service';
import { EnforcementService, type Actor, type ClientInfo } from '../moderation/enforcement.service';
import { UserNoticeService } from '../moderation/user-notice.service';
import type {
  ApproveVerificationDto,
  RejectVerificationDto,
  SubmitVerificationDto,
  VerificationListQueryDto,
} from './dto/verification.dto';

interface SubmittedInfo {
  fullName?: string;
  statement?: string;
  links?: string[];
  documentKeys?: string[];
}

/** Verified-badge requests: the user flow (`/me/verification`) and the staff queue. */
@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly media: MediaUrlService,
    private readonly assets: MediaAssetsService,
    private readonly users: UserMiniPresenter,
    private readonly enforcement: EnforcementService,
    private readonly notices: UserNoticeService,
  ) {}

  // ───────────────────────────── user side ─────────────────────────────

  private mine(request: VerificationRequest) {
    const info = (request.submittedInfo ?? {}) as SubmittedInfo;
    return {
      id: request.id,
      status: request.status,
      category: request.category,
      fullName: info.fullName ?? null,
      statement: info.statement ?? null,
      links: info.links ?? [],
      documentsCount: info.documentKeys?.length ?? 0,
      reviewNote: request.status === 'PENDING' ? null : request.reviewNote,
      createdAt: request.createdAt.toISOString(),
      reviewedAt: request.reviewedAt?.toISOString() ?? null,
    };
  }

  async getMine(userId: string) {
    const [user, latest] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { isVerified: true, verifiedAt: true },
      }),
      this.prisma.verificationRequest.findFirst({
        where: { userId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    return {
      isVerified: user.isVerified,
      verifiedAt: user.verifiedAt?.toISOString() ?? null,
      request: latest ? this.mine(latest) : null,
    };
  }

  async submit(userId: string, dto: SubmitVerificationDto) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { isVerified: true },
    });
    if (user.isVerified) throw ApiException.conflict('Your account is already verified');
    const request = await this.prisma.$transaction(async (tx) => {
      // serialise concurrent submissions of one user: at most one PENDING request
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`verification:${userId}`}))`;
      const pending = await tx.verificationRequest.findFirst({
        where: { userId, status: 'PENDING' },
        select: { id: true },
      });
      if (pending) throw ApiException.conflict('You already have a pending verification request');
      const documentKeys: string[] = [];
      for (const uploadId of dto.documentUploadIds) {
        const claimed = await this.assets.claim(userId, uploadId, 'VERIFICATION_DOCUMENT', tx);
        if (!claimed.key.startsWith(`verification/${userId}/`)) {
          throw ApiException.badRequest('Invalid verification document');
        }
        documentKeys.push(claimed.key);
      }
      return tx.verificationRequest.create({
        data: {
          userId,
          category: dto.category ?? null,
          submittedInfo: {
            fullName: dto.fullName,
            statement: dto.statement,
            links: dto.links,
            documentKeys,
          } satisfies SubmittedInfo as Prisma.InputJsonValue,
        },
      });
    });
    await this.audit.log({
      actorId: userId,
      action: 'verification.submit',
      entityType: 'verification_request',
      entityId: request.id,
      metadata: { documents: dto.documentUploadIds.length },
    });
    return this.mine(request);
  }

  // ───────────────────────────── staff side ─────────────────────────────

  /** Admin view with short-lived signed document URLs; links are limited to http(s). */
  async toAdminView(request: VerificationRequest) {
    return (await this.toAdminViews([request]))[0];
  }

  async toAdminViews(requests: VerificationRequest[]) {
    const infos = requests.map((r) => (r.submittedInfo ?? {}) as SubmittedInfo);
    const keys = infos.flatMap((i) => i.documentKeys ?? []);
    const [minis, urls, assets] = await Promise.all([
      this.users.byIds(requests.flatMap((r) => [r.userId, r.reviewerId])),
      this.media.urls(keys),
      keys.length
        ? this.prisma.mediaAsset.findMany({
            where: { key: { in: keys } },
            select: { key: true, mimeType: true },
          })
        : [],
    ]);
    const mime = new Map(assets.map((a) => [a.key, a.mimeType]));
    return requests.map((r, i) => ({
      id: r.id,
      user: minis.get(r.userId) ?? {
        id: r.userId,
        username: 'deleted',
        displayName: null,
        avatarUrl: null,
        isVerified: false,
      },
      status: r.status,
      category: r.category,
      submittedInfo: {
        fullName: infos[i].fullName ?? null,
        statement: infos[i].statement ?? null,
        links: (infos[i].links ?? []).filter((l) => /^https?:\/\//i.test(l)),
        documents: (infos[i].documentKeys ?? [])
          .map((key) => ({
            url: urls.get(key) ?? null,
            name: key.split('/').pop() ?? null,
            mimeType: mime.get(key) ?? null,
          }))
          .filter(
            (d): d is { url: string; name: string | null; mimeType: string | null } =>
              !!d.url && /^https?:\/\//i.test(d.url),
          ),
      },
      reviewer: r.reviewerId ? (minis.get(r.reviewerId) ?? null) : null,
      reviewNote: r.reviewNote,
      createdAt: r.createdAt.toISOString(),
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
    }));
  }

  async list(query: VerificationListQueryDto) {
    const where: Prisma.VerificationRequestWhereInput = query.status
      ? { status: query.status }
      : {};
    const { skip, take, page, pageSize } = adminPageArgs(query);
    const [rows, total] = await Promise.all([
      this.prisma.verificationRequest.findMany({
        where,
        skip,
        take,
        orderBy: resolveSort(query.sort, query.order, ['createdAt'] as const, 'createdAt'),
      }),
      this.prisma.verificationRequest.count({ where }),
    ]);
    return toAdminPage(await this.toAdminViews(rows), total, page, pageSize);
  }

  async approve(actor: Actor, id: string, dto: ApproveVerificationDto, client: ClientInfo) {
    return this.review(actor, id, 'APPROVED', dto.note ?? null, client);
  }

  async reject(actor: Actor, id: string, dto: RejectVerificationDto, client: ClientInfo) {
    return this.review(actor, id, 'REJECTED', dto.note, client);
  }

  private async review(
    actor: Actor,
    id: string,
    status: 'APPROVED' | 'REJECTED',
    note: string | null,
    client: ClientInfo,
  ) {
    await this.enforcement.run(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id::text AS id FROM verification_requests WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked.length === 0) throw ApiException.notFound('Verification request not found');
      const request = await tx.verificationRequest.findUniqueOrThrow({ where: { id } });
      if (request.status !== 'PENDING') throw ApiException.conflict('Request is already reviewed');
      await tx.verificationRequest.update({
        where: { id },
        data: { status, reviewerId: actor.id, reviewNote: note, reviewedAt: new Date() },
      });
      if (status === 'APPROVED') {
        const applied = await this.enforcement.applyVerification(
          tx,
          actor,
          request.userId,
          true,
          { client },
          { idempotent: true, metadata: { requestId: id } },
        );
        return { result: undefined, after: applied.after };
      }
      await this.audit.logWithin(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.verification.reject',
        entityType: 'verification_request',
        entityId: id,
        metadata: { userId: request.userId },
        ip: client.ip,
        userAgent: client.userAgent,
      });
      return {
        result: undefined,
        after: [
          () =>
            this.notices.send({
              userId: request.userId,
              kind: 'VERIFICATION_REJECTED',
              reason: note,
              entityType: 'verification_request',
              entityId: id,
              mail: false,
            }),
        ],
      };
    });
    const row = await this.prisma.verificationRequest.findUniqueOrThrow({ where: { id } });
    return this.toAdminView(row);
  }
}
