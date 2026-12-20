import { pipeline } from 'node:stream/promises';
import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Put,
  Req,
  Res,
  HttpStatus,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ErrorCode, isPrivateKey } from '@nova/shared-contracts';
import {
  appendQueryToPlaylist,
  assertStorageKey,
  CACHE_CONTROL,
  contentTypeFromKey,
  PayloadTooLargeError,
  verifyLocalRequest,
  type StorageProvider,
} from '@nova/storage';
import type { Request, Response } from 'express';
import { Public } from '../../common/auth';
import { ApiException } from '../../common/errors';
import { STORAGE_PROVIDER } from '../../common/media';
import { ApiErrorResponse } from '../../common/swagger';
import { PrismaService } from '../../database';
import { ModerationStatus, Visibility } from '../../generated/prisma/client';
import { SkipThrottle } from '@nestjs/throttler';
import { AppConfigService } from '../../config';
import { resolveRange } from './http-range';

const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
/** Source uploads are only readable with a token even though they are not under a private prefix. */
const VIDEO_SOURCE_KEY = /^videos\/[^/]+\/source\.[a-z0-9]+$/;
const FORBIDDEN_MESSAGE = 'Invalid or expired media token';
/** HLS/MP4 outputs: readable without a token only while the video itself is publicly visible. */
const VIDEO_PLAYBACK_KEY = /^videos\/([0-9a-fA-F-]{36})\/(?:hls|mp4)\//;
const PUBLIC_CHECK_TTL_MS = 5_000;
const PUBLIC_CHECK_MAX_ENTRIES = 2_000;

/** Keys that are never served without a signed token. */
export function requiresToken(key: string): boolean {
  return isPrivateKey(key) || VIDEO_SOURCE_KEY.test(key);
}

function keyFromParam(raw: string | string[] | undefined): string {
  const key = Array.isArray(raw) ? raw.join('/') : (raw ?? '');
  try {
    assertStorageKey(key);
  } catch {
    throw ApiException.notFound('Not found');
  }
  return key;
}

/**
 * Development / single-node adapter for `STORAGE_PROVIDER=local`: accepts signed direct uploads
 * (`PUT /storage/local/*`) and serves media (`GET /media/*`). Both routes answer `404` for any other
 * provider (S3 clients talk to the bucket / CDN directly). Authorisation is purely the HMAC token
 * produced by the API when it built the URL (`@nova/storage` `verifyLocalRequest`).
 */
@ApiTags('Storage (local adapter)')
@Controller()
export class LocalStorageController {
  constructor(
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {}

  private readonly publicChecks = new Map<string, { value: boolean; until: number }>();

  /** Short-lived cache so a burst of segment requests costs one query; a visibility change applies within seconds. */
  private async isPublicVideo(videoId: string): Promise<boolean> {
    const now = Date.now();
    const cached = this.publicChecks.get(videoId);
    if (cached && cached.until > now) return cached.value;
    const row = await this.prisma.video.findFirst({
      where: {
        id: videoId,
        deletedAt: null,
        visibility: Visibility.PUBLIC,
        publishedAt: { not: null },
        moderationStatus: ModerationStatus.ACTIVE,
        author: { isPrivate: false },
      },
      select: { id: true },
    });
    if (this.publicChecks.size >= PUBLIC_CHECK_MAX_ENTRIES) this.publicChecks.clear();
    this.publicChecks.set(videoId, { value: row !== null, until: now + PUBLIC_CHECK_TTL_MS });
    return row !== null;
  }

  @Public()
  @SkipThrottle()
  @Put('storage/local/*key')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Signed direct upload (local storage adapter)',
    description:
      'Streams the request body to disk. The URL is minted by `POST /uploads` / `POST /videos`; the HMAC binds ' +
      'the key, `Content-Type`, maximum size and expiry. Only available when `STORAGE_PROVIDER=local`.',
  })
  @ApiParam({ name: 'key', description: 'Storage key', type: String })
  @ApiQuery({ name: 'exp', description: 'Expiry (unix seconds)' })
  @ApiQuery({ name: 'max', description: 'Maximum body size in bytes' })
  @ApiQuery({ name: 'sig', description: 'HMAC signature' })
  @ApiErrorResponse(403, 'Invalid, tampered or expired token')
  @ApiErrorResponse(413, 'Body larger than the signed maximum')
  async upload(@Param('key') rawKey: string | string[], @Req() req: Request): Promise<void> {
    this.requireLocal();
    const key = keyFromParam(rawKey);
    const verified = verifyLocalRequest({
      method: 'PUT',
      key,
      query: req.query as Record<string, unknown>,
      secret: this.config.mediaSigningSecret,
      contentType: req.headers['content-type'],
    });
    if (!verified.ok || verified.kind !== 'upload') {
      throw ApiException.forbidden(FORBIDDEN_MESSAGE);
    }
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > verified.maxBytes)
      throw tooLarge(verified.maxBytes);
    try {
      await this.storage.put({
        key,
        body: req,
        contentType: verified.contentType,
        maxBytes: verified.maxBytes,
      });
    } catch (err) {
      if (err instanceof PayloadTooLargeError) throw tooLarge(verified.maxBytes);
      throw err;
    }
  }

  @Public()
  @SkipThrottle()
  @Get('media/*key')
  @ApiOperation({
    summary: 'Serve media (local storage adapter)',
    description:
      'Public keys are served without a token; private prefixes (`chat/`, `verification/`) and original ' +
      'video sources need `?exp&sig` (object token) or `?exp&sig&prefix=<prefix/>` (prefix token, e.g. a whole HLS ' +
      'tree – playlists are rewritten so relative URLs keep the token). Supports `Range`.',
  })
  @ApiParam({ name: 'key', description: 'Storage key', type: String })
  @ApiQuery({ name: 'exp', required: false })
  @ApiQuery({ name: 'sig', required: false })
  @ApiQuery({ name: 'prefix', required: false })
  @ApiOkResponse({ description: 'The object (or `206` for a byte range)' })
  @ApiErrorResponse(403, 'Token missing, invalid or expired')
  @ApiErrorResponse(404, 'No such object')
  @ApiErrorResponse(416, 'Range not satisfiable')
  async serve(
    @Param('key') rawKey: string | string[],
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    this.requireLocal();
    const key = keyFromParam(rawKey);
    const query = req.query as Record<string, unknown>;
    const hasToken =
      query.sig !== undefined || query.exp !== undefined || query.prefix !== undefined;

    const playback = VIDEO_PLAYBACK_KEY.exec(key);
    if (!hasToken && playback && !(await this.isPublicVideo(playback[1]!)))
      throw ApiException.forbidden(FORBIDDEN_MESSAGE);

    let tokenQuery: string | null = null;
    let tokenExpiresAt: Date | null = null;
    if (hasToken || requiresToken(key)) {
      const verified = verifyLocalRequest({
        method: 'GET',
        key,
        query,
        secret: this.config.mediaSigningSecret,
      });
      if (!verified.ok || verified.kind === 'upload')
        throw ApiException.forbidden(FORBIDDEN_MESSAGE);
      tokenExpiresAt = verified.expiresAt;
      if (verified.kind === 'prefix') {
        tokenQuery = new URLSearchParams({
          exp: String(query.exp),
          sig: String(query.sig),
          prefix: verified.prefix,
        }).toString();
      }
    }

    const head = await this.storage.head(key);
    if (!head.exists) throw ApiException.notFound('Not found');

    const isPlaylist = key.endsWith('.m3u8');
    res.setHeader('Content-Type', head.contentType ?? contentTypeFromKey(key));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', this.cacheControl(key, isPlaylist, tokenExpiresAt));

    if (isPlaylist && tokenQuery) {
      if (head.sizeBytes > MAX_PLAYLIST_BYTES) throw ApiException.notFound('Not found');
      const chunks: Buffer[] = [];
      for await (const chunk of await this.storage.getStream(key))
        chunks.push(Buffer.from(chunk as Buffer));
      const body = Buffer.from(
        appendQueryToPlaylist(Buffer.concat(chunks).toString('utf8'), tokenQuery),
        'utf8',
      );
      res.status(HttpStatus.OK).setHeader('Content-Length', body.length);
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    const range = resolveRange(req.headers.range, head.sizeBytes);
    if (range === 'unsatisfiable') {
      res.setHeader('Content-Range', `bytes */${head.sizeBytes}`);
      throw new ApiException(416, ErrorCode.VALIDATION_FAILED, 'Range not satisfiable');
    }
    if (range) {
      res.status(HttpStatus.PARTIAL_CONTENT);
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${head.sizeBytes}`);
      res.setHeader('Content-Length', range.end - range.start + 1);
    } else {
      res.status(HttpStatus.OK);
      res.setHeader('Content-Length', head.sizeBytes);
    }
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = await this.storage.getStream(key, range ?? undefined);
    try {
      await pipeline(stream, res);
    } catch {
      res.destroy();
    }
  }

  private cacheControl(key: string, isPlaylist: boolean, tokenExpiresAt: Date | null): string {
    if (isPrivateKey(key)) return CACHE_CONTROL.private;
    if (tokenExpiresAt) {
      const remaining = Math.max(Math.floor((tokenExpiresAt.getTime() - Date.now()) / 1000), 0);
      return `private, max-age=${Math.min(remaining, 300)}`;
    }
    if (isPlaylist) return CACHE_CONTROL.playlist;
    if (/\.(ts|m4s|mp4)$/.test(key)) return CACHE_CONTROL.immutable;
    return 'public, max-age=86400';
  }

  private requireLocal(): void {
    if (this.storage.name !== 'local') throw ApiException.notFound('Not found');
  }
}

function tooLarge(maxBytes: number): ApiException {
  return new ApiException(413, ErrorCode.PAYLOAD_TOO_LARGE, 'Upload exceeds the allowed size', {
    maxBytes,
  });
}
