import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_SETTING_KEYS, ErrorCode, isPrivateKey } from '@nova/shared-contracts';
import { normalizeContentType, type StorageProvider } from '@nova/storage';
import { STORAGE_PROVIDER } from '../../common/media';
import { MALWARE_SCANNER, type MalwareScanner } from '../../common/malware';
import { SecurityEventsService } from '../../common/security';
import { ApiException } from '../../common/errors';
import { AppSettingsService } from '../../common/settings';
import { AppConfigService } from '../../config';
import { PrismaService } from '../../database';
import {
  MediaAssetStatus,
  MediaPurpose,
  Prisma,
  type MediaAsset,
} from '../../generated/prisma/client';
import type { CreateUploadDto, UploadCompletedDto, UploadTargetDto } from './dto/upload.dto';
import {
  allowedMimeTypes,
  buildUploadKey,
  contentMatchesMime,
  extensionForMime,
  isAllowedMime,
  maxBytesForPurpose,
  SNIFF_BYTES,
} from './upload-policy';

/** Signed upload URLs live this long (S3 presign and local tokens). */
export const UPLOAD_URL_TTL_SECONDS = 15 * 60;
/** `complete` is still accepted this long after the upload URL expired (the PUT may have finished just in time). */
export const COMPLETE_GRACE_SECONDS = 5 * 60;
/** Outstanding (not yet completed) uploads one user may hold. */
export const MAX_PENDING_UPLOADS_PER_USER = 50;

export type PrismaTx = Prisma.TransactionClient;

/** A validated, owned, completed upload that another entity may now reference by `key`. */
export interface ClaimedUpload {
  id: string;
  key: string;
  purpose: MediaPurpose;
  mimeType: string;
  sizeBytes: number;
  isPrivate: boolean;
}

export interface CreateUploadOptions {
  /** Pre-determined asset id/key (used by `POST /videos`, whose key derives from the video id). */
  id?: string;
  key?: string;
}

/**
 * Upload lifecycle shared by every feature that accepts user files:
 *
 * 1. `createUpload` – validates purpose/MIME/size and returns a signed direct-to-storage target,
 * 2. `complete` – HEAD-verifies the object, checks size and magic bytes, marks the asset `UPLOADED`,
 * 3. `claim` – **other modules call this before storing a key** (avatar, project image, story, chat
 *    media, verification documents, video cover …). It proves the key belongs to the caller, has the
 *    expected purpose and is fully uploaded, and marks it as in use so cleanup never removes it.
 * 4. `release` – delete an asset (and its object) once the referencing entity no longer needs it.
 */
@Injectable()
export class MediaAssetsService {
  private readonly logger = new Logger(MediaAssetsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly settings: AppSettingsService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    @Inject(MALWARE_SCANNER) private readonly scanner: MalwareScanner,
    private readonly security: SecurityEventsService,
  ) {}

  // ───────────────────────────── create ─────────────────────────────

  async createUpload(
    userId: string,
    input: Pick<CreateUploadDto, 'purpose' | 'mimeType' | 'sizeBytes'>,
    options: CreateUploadOptions = {},
  ): Promise<{ asset: MediaAsset; target: UploadTargetDto }> {
    const { purpose, mimeType, sizeBytes } = input;
    if (!isAllowedMime(purpose, mimeType)) {
      throw new ApiException(
        415,
        ErrorCode.UNSUPPORTED_MEDIA_TYPE,
        `Unsupported file type "${mimeType}" for ${purpose}`,
        { allowed: [...allowedMimeTypes(purpose)] },
      );
    }
    const maxBytes = await this.maxBytes(purpose);
    if (sizeBytes > maxBytes) {
      throw new ApiException(
        413,
        ErrorCode.PAYLOAD_TOO_LARGE,
        `File is too large (maximum ${Math.floor(maxBytes / 1024 / 1024)} MB)`,
        { maxBytes },
      );
    }
    const pending = await this.prisma.mediaAsset.count({
      where: { ownerId: userId, status: MediaAssetStatus.PENDING, expiresAt: { gt: new Date() } },
    });
    if (pending >= MAX_PENDING_UPLOADS_PER_USER) {
      throw ApiException.tooManyRequests(60, 'Too many unfinished uploads, finish or cancel some');
    }

    const id = options.id ?? randomUUID();
    const key = options.key ?? buildUploadKey(purpose, userId, id, mimeType);
    const target = await this.storage.createUploadUrl({
      key,
      contentType: mimeType,
      sizeBytes,
      expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
    });
    const asset = await this.prisma.mediaAsset.create({
      data: {
        id,
        ownerId: userId,
        purpose,
        key,
        mimeType,
        sizeBytes: BigInt(sizeBytes),
        isPrivate: isPrivateKey(key),
        expiresAt: target.expiresAt,
      },
    });
    return { asset, target: toTargetDto(asset, target) };
  }

  /** Fresh signed target for a still-pending upload (retry after expiry). */
  async refreshTarget(userId: string, uploadId: string): Promise<UploadTargetDto> {
    const asset = await this.findOwned(userId, uploadId);
    if (asset.status !== MediaAssetStatus.PENDING) {
      throw ApiException.conflict('Upload already completed', ErrorCode.CONFLICT);
    }
    const target = await this.storage.createUploadUrl({
      key: asset.key,
      contentType: asset.mimeType,
      sizeBytes: Number(asset.sizeBytes),
      expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
    });
    const updated = await this.prisma.mediaAsset.update({
      where: { id: asset.id },
      data: { expiresAt: target.expiresAt },
    });
    return toTargetDto(updated, target);
  }

  // ───────────────────────────── complete ─────────────────────────────

  /**
   * Verifies the uploaded object (exists, ≤ declared size, content type, magic bytes) and marks the asset
   * `UPLOADED`. Idempotent for already completed assets. Rejected objects are deleted.
   */
  async complete(userId: string, uploadId: string): Promise<MediaAsset> {
    const asset = await this.findOwned(userId, uploadId);
    if (asset.status === MediaAssetStatus.UPLOADED) return asset;
    if (asset.status !== MediaAssetStatus.PENDING) {
      throw ApiException.notFound('Upload not found');
    }
    const deadline = (asset.expiresAt ?? asset.createdAt).getTime() + COMPLETE_GRACE_SECONDS * 1000;
    if (Date.now() > deadline) {
      await this.discard(asset);
      throw new ApiException(410, ErrorCode.UPLOAD_EXPIRED, 'The upload has expired, start again');
    }

    const head = await this.storage.head(asset.key);
    if (!head.exists) {
      throw ApiException.conflict(
        'The file has not been uploaded yet',
        ErrorCode.UPLOAD_NOT_COMPLETE,
      );
    }
    const declared = Number(asset.sizeBytes);
    const maxBytes = await this.maxBytes(asset.purpose);
    const reject = async (
      message: string,
      event: 'UPLOAD_REJECTED' | 'MALWARE_DETECTED' = 'UPLOAD_REJECTED',
      signature?: string,
    ): Promise<never> => {
      await this.discard(asset, MediaAssetStatus.REJECTED);
      await this.security.record(event, {
        actorId: userId,
        entityType: 'upload',
        entityId: asset.id,
        metadata: {
          purpose: asset.purpose,
          mimeType: asset.mimeType,
          ...(signature ? { malware: signature } : {}),
        },
      });
      throw new ApiException(400, ErrorCode.UPLOAD_INVALID, message);
    };
    if (head.sizeBytes <= 0) return reject('The uploaded file is empty');
    if (head.sizeBytes > declared || head.sizeBytes > maxBytes) {
      return reject('The uploaded file is larger than declared');
    }
    const storedType = normalizeContentType(head.contentType);
    if (storedType && storedType !== 'application/octet-stream' && storedType !== asset.mimeType) {
      return reject('The uploaded file type does not match the declared type');
    }
    const bytes = await this.storage.readRange(
      asset.key,
      0,
      Math.min(SNIFF_BYTES, head.sizeBytes) - 1,
    );
    if (!contentMatchesMime(bytes, asset.mimeType)) {
      return reject('The file content does not match its declared type');
    }
    // Antivirus scan (videos are validated and re-encoded by the isolated video worker instead).
    if (this.scanner.active && asset.purpose !== MediaPurpose.VIDEO_SOURCE) {
      const verdict = await this.scanner.scan(await this.storage.getStream(asset.key));
      if (verdict.status === 'infected') {
        return reject(
          'The file was rejected by the security scan',
          'MALWARE_DETECTED',
          verdict.signature,
        );
      }
      if (verdict.status === 'error') {
        // Fail closed: an unscanned file never becomes usable. The upload stays pending so the client can retry.
        throw new ApiException(
          503,
          ErrorCode.INTERNAL_ERROR,
          'The file could not be scanned right now, please try again shortly',
        );
      }
    }

    // Conditional update keeps concurrent `complete` calls idempotent.
    await this.prisma.mediaAsset.updateMany({
      where: { id: asset.id, status: MediaAssetStatus.PENDING },
      data: {
        status: MediaAssetStatus.UPLOADED,
        sizeBytes: BigInt(head.sizeBytes),
        uploadedAt: new Date(),
      },
    });
    return this.findOwned(userId, uploadId);
  }

  toCompleted(asset: MediaAsset): UploadCompletedDto {
    return {
      id: asset.id,
      status: asset.status,
      key: asset.key,
      sizeBytes: Number(asset.sizeBytes),
    };
  }

  // ───────────────────────────── claim / release ─────────────────────────────

  /**
   * Validates that `uploadIdOrKey` is an UPLOADED asset of `userId` with one of the expected purposes and
   * marks it as claimed. Idempotent (claiming an already claimed asset of the same owner succeeds so a
   * `PATCH` that repeats the same upload id keeps working).
   *
   * Errors: unknown/foreign/deleted/rejected → `404 NOT_FOUND`; wrong purpose → `400 UPLOAD_INVALID`;
   * not completed yet → `409 UPLOAD_NOT_COMPLETE`.
   *
   * Pass `tx` to claim atomically with the entity that references the key.
   */
  async claim(
    userId: string,
    uploadIdOrKey: string,
    purpose: MediaPurpose | MediaPurpose[],
    tx?: PrismaTx,
  ): Promise<ClaimedUpload> {
    const db = tx ?? this.prisma;
    const purposes = Array.isArray(purpose) ? purpose : [purpose];
    const isId = UUID_RE.test(uploadIdOrKey);
    const asset = await db.mediaAsset.findFirst({
      where: isId
        ? { id: uploadIdOrKey, ownerId: userId }
        : { key: uploadIdOrKey, ownerId: userId },
    });
    if (
      !asset ||
      asset.status === MediaAssetStatus.DELETED ||
      asset.status === MediaAssetStatus.REJECTED
    ) {
      throw ApiException.notFound('Upload not found');
    }
    if (!purposes.includes(asset.purpose)) {
      throw new ApiException(400, ErrorCode.UPLOAD_INVALID, 'The upload has the wrong purpose');
    }
    if (asset.status !== MediaAssetStatus.UPLOADED) {
      throw ApiException.conflict('The upload is not complete', ErrorCode.UPLOAD_NOT_COMPLETE);
    }
    if (!asset.claimedAt) {
      await db.mediaAsset.updateMany({
        where: { id: asset.id, claimedAt: null },
        data: { claimedAt: new Date() },
      });
    }
    return {
      id: asset.id,
      key: asset.key,
      purpose: asset.purpose,
      mimeType: asset.mimeType,
      sizeBytes: Number(asset.sizeBytes),
      isPrivate: asset.isPrivate,
    };
  }

  /** Deletes the asset row and its object (best effort for the object). Unknown keys are ignored. */
  async release(key: string | null | undefined): Promise<void> {
    if (!key) return;
    await this.prisma.mediaAsset.deleteMany({ where: { key } });
    await this.storage.delete(key).catch((err: unknown) => {
      this.logger.warn(`Could not delete object ${key}: ${String(err)}`);
    });
  }

  /** Owner-initiated abort of an upload that no entity references yet. */
  async delete(userId: string, uploadId: string): Promise<void> {
    const asset = await this.findOwned(userId, uploadId);
    if (asset.claimedAt) {
      throw ApiException.conflict('The upload is already in use', ErrorCode.CONFLICT);
    }
    await this.release(asset.key);
  }

  async findOwned(userId: string, uploadId: string): Promise<MediaAsset> {
    const asset = UUID_RE.test(uploadId)
      ? await this.prisma.mediaAsset.findFirst({ where: { id: uploadId, ownerId: userId } })
      : null;
    if (!asset || asset.status === MediaAssetStatus.DELETED) {
      throw ApiException.notFound('Upload not found');
    }
    return asset;
  }

  async maxBytes(purpose: MediaPurpose): Promise<number> {
    const maxVideoMb = await this.settings.getNumber(APP_SETTING_KEYS.MAX_VIDEO_MB);
    return maxBytesForPurpose(purpose, {
      maxImageMb: this.config.uploads.maxImageMb,
      maxVideoMb,
    });
  }

  extensionFor(mimeType: string): string {
    return extensionForMime(mimeType);
  }

  private async discard(
    asset: MediaAsset,
    status: MediaAssetStatus = MediaAssetStatus.DELETED,
  ): Promise<void> {
    await this.prisma.mediaAsset.update({ where: { id: asset.id }, data: { status } });
    await this.storage.delete(asset.key).catch(() => undefined);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toTargetDto(
  asset: MediaAsset,
  target: { url: string; method: 'PUT'; headers: Record<string, string>; expiresAt: Date },
): UploadTargetDto {
  return {
    uploadId: asset.id,
    key: asset.key,
    method: target.method,
    url: target.url,
    headers: target.headers,
    expiresAt: target.expiresAt.toISOString(),
  };
}
