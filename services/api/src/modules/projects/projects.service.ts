import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@nova/shared-contracts';
import { ApiException } from '../../common/errors';
import { FeaturePortsService } from '../../common/ports';
import { VisibilityService } from '../../common/privacy';
import { Prisma, PrismaService } from '../../database';
import { MediaPurpose } from '../../generated/prisma/client';
import { MediaAssetsService } from '../media/media-assets.service';
import type {
  CreateProjectDto,
  ProjectLikeResultDto,
  ProjectViewDto,
  UpdateProjectDto,
} from './dto/project.dto';
import { ProjectPresenter, projectSelect } from './project.presenter';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Projects CRUD. Images are claimed from completed `PROJECT_IMAGE` uploads inside the write transaction;
 * images dropped by a PATCH (or all of them on DELETE) are released after commit. Deletes are soft.
 */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    private readonly presenter: ProjectPresenter,
    private readonly media: MediaAssetsService,
    private readonly ports: FeaturePortsService,
  ) {}

  async get(id: string, viewerId: string | null): Promise<ProjectViewDto> {
    const row = await this.findVisible(id, viewerId);
    return this.presenter.toView(row, viewerId);
  }

  async create(ownerId: string, dto: CreateProjectDto): Promise<ProjectViewDto> {
    const videoIds = await this.ownVideoIds(ownerId, dto.videoIds);
    const id = await this.prisma.$transaction(async (tx) => {
      const project = await tx.project.create({
        data: {
          ownerId,
          name: dto.name,
          description: dto.description ?? null,
          skills: dedupe(dto.skills ?? []),
          externalUrl: dto.externalUrl ?? null,
          completedAt: dto.completedAt ?? null,
          visibility: dto.visibility,
          isFeatured: dto.isFeatured ?? false,
          videos: { create: videoIds.map((videoId, sortOrder) => ({ videoId, sortOrder })) },
        },
        select: { id: true },
      });
      const keys = await this.claimImages(ownerId, dto.imageUploadIds ?? [], tx);
      if (keys.length > 0) {
        await tx.projectImage.createMany({
          data: keys.map((key, sortOrder) => ({ projectId: project.id, key, sortOrder })),
        });
      }
      return project.id;
    });
    return this.get(id, ownerId);
  }

  async update(id: string, userId: string, dto: UpdateProjectDto): Promise<ProjectViewDto> {
    const existing = await this.findOwned(id, userId);
    const videoIds = dto.videoIds ? await this.ownVideoIds(userId, dto.videoIds) : null;
    const released: string[] = [];

    await this.prisma.$transaction(async (tx) => {
      await tx.project.update({
        where: { id },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.skills !== undefined && { skills: dedupe(dto.skills) }),
          ...(dto.externalUrl !== undefined && { externalUrl: dto.externalUrl }),
          ...(dto.completedAt !== undefined && { completedAt: dto.completedAt }),
          ...(dto.visibility !== undefined && { visibility: dto.visibility }),
          ...(dto.isFeatured !== undefined && { isFeatured: dto.isFeatured }),
        },
      });
      if (videoIds) {
        await tx.projectVideo.deleteMany({ where: { projectId: id } });
        await tx.projectVideo.createMany({
          data: videoIds.map((videoId, sortOrder) => ({ projectId: id, videoId, sortOrder })),
        });
      }
      if (dto.imageUploadIds) {
        const current = await tx.projectImage.findMany({ where: { projectId: id } });
        const byId = new Map(current.map((img) => [img.id, img]));
        const keep: Array<{ existingId?: string; key: string }> = [];
        for (const ref of dto.imageUploadIds) {
          const kept = byId.get(ref);
          if (kept) keep.push({ existingId: kept.id, key: kept.key });
          else keep.push({ key: (await this.claimImages(userId, [ref], tx))[0] });
        }
        const keptIds = new Set(keep.flatMap((k) => (k.existingId ? [k.existingId] : [])));
        for (const img of current) if (!keptIds.has(img.id)) released.push(img.key);
        await tx.projectImage.deleteMany({ where: { projectId: id, id: { notIn: [...keptIds] } } });
        for (const [sortOrder, item] of keep.entries()) {
          if (item.existingId) {
            await tx.projectImage.update({ where: { id: item.existingId }, data: { sortOrder } });
          } else {
            await tx.projectImage.create({ data: { projectId: id, key: item.key, sortOrder } });
          }
        }
      }
    });
    await Promise.all(released.map((key) => this.media.release(key)));
    void existing;
    return this.get(id, userId);
  }

  async remove(id: string, userId: string): Promise<void> {
    await this.findOwned(id, userId);
    const images = await this.prisma.$transaction(async (tx) => {
      const done = await tx.project.updateMany({
        where: { id, deletedAt: null },
        data: { deletedAt: new Date(), isFeatured: false },
      });
      if (done.count === 0) return [];
      const rows = await tx.projectImage.findMany({
        where: { projectId: id },
        select: { key: true },
      });
      await tx.projectImage.deleteMany({ where: { projectId: id } });
      return rows;
    });
    await Promise.all(images.map((img) => this.media.release(img.key)));
  }

  async like(id: string, userId: string): Promise<ProjectLikeResultDto> {
    const project = await this.findVisibleHead(id, userId);
    const result = await this.prisma.$transaction(async (tx) => {
      const created = await tx.projectLike.createMany({
        data: { userId, projectId: id },
        skipDuplicates: true,
      });
      if (created.count === 1) {
        await tx.project.update({ where: { id }, data: { likesCount: { increment: 1 } } });
      }
      const current = await tx.project.findUniqueOrThrow({
        where: { id },
        select: { likesCount: true },
      });
      return { created: created.count === 1, likesCount: current.likesCount };
    });
    if (result.created && project.ownerId !== userId) {
      await this.ports.notify({
        type: 'PROJECT_LIKE',
        recipientId: project.ownerId,
        actorId: userId,
        entityType: 'project',
        entityId: id,
        data: { projectId: id },
      });
    }
    return { liked: true, likesCount: result.likesCount };
  }

  async unlike(id: string, userId: string): Promise<ProjectLikeResultDto> {
    await this.findVisibleHead(id, userId);
    const likesCount = await this.prisma.$transaction(async (tx) => {
      const removed = await tx.projectLike.deleteMany({ where: { userId, projectId: id } });
      if (removed.count === 1) {
        await tx.$executeRaw`UPDATE projects SET "likesCount" = GREATEST("likesCount" - 1, 0)
          WHERE id = ${id}::uuid`;
      }
      const current = await tx.project.findUniqueOrThrow({
        where: { id },
        select: { likesCount: true },
      });
      return current.likesCount;
    });
    return { liked: false, likesCount };
  }

  /** Visible project (404 otherwise) – used by report/share style callers. */
  findVisibleHead(id: string, viewerId: string | null) {
    return this.findHead(id, viewerId);
  }

  // ────────────────────────────── helpers ──────────────────────────────

  private async findHead(id: string, viewerId: string | null) {
    const project = await this.prisma.project.findFirst({
      where: { AND: [this.visibility.projectVisibleWhere(viewerId), { id }] },
      select: { id: true, ownerId: true },
    });
    if (!project) throw ApiException.notFound('Project not found');
    return project;
  }

  private async findVisible(id: string, viewerId: string | null) {
    const row = await this.prisma.project.findFirst({
      where: { AND: [this.visibility.projectVisibleWhere(viewerId), { id }] },
      select: projectSelect(viewerId),
    });
    if (!row) throw ApiException.notFound('Project not found');
    return row;
  }

  /** 404 when the caller cannot see the project, 403 when they can see but do not own it. */
  private async findOwned(id: string, userId: string) {
    const project = await this.findHead(id, userId);
    if (project.ownerId !== userId) throw ApiException.forbidden('Not your project');
    return project;
  }

  private async ownVideoIds(ownerId: string, ids: string[] | undefined): Promise<string[]> {
    const unique = [...new Set(ids ?? [])];
    if (unique.length === 0) return [];
    const found = await this.prisma.video.findMany({
      where: { id: { in: unique }, authorId: ownerId, deletedAt: null },
      select: { id: true },
    });
    if (found.length !== unique.length) {
      throw ApiException.badRequest(
        'videoIds must reference your own, non-deleted videos',
        ErrorCode.VALIDATION_FAILED,
      );
    }
    return unique;
  }

  private async claimImages(
    ownerId: string,
    uploadIds: string[],
    tx: Prisma.TransactionClient,
  ): Promise<string[]> {
    const keys: string[] = [];
    for (const uploadId of new Set(uploadIds)) {
      if (!UUID_RE.test(uploadId)) throw ApiException.notFound('Upload not found');
      const claimed = await this.media.claim(ownerId, uploadId, MediaPurpose.PROJECT_IMAGE, tx);
      keys.push(claimed.key);
    }
    return keys;
  }
}

const dedupe = (values: string[]): string[] => [
  ...new Set(values.map((v) => v.trim()).filter(Boolean)),
];
