import * as path from 'node:path';
import type { StorageProvider } from '@nova/storage';
import { TransientProcessingError } from '../errors';
import { decodeCheck } from '../ffmpeg/decode-check';
import { probeFile, type ProbeResult } from '../ffmpeg/probe';
import { assertFreeSpace } from '../work-dir';
import { sniffFile, type SniffResult } from './sniff';
import type { PipelineDeps } from './types';
import { isStorageNotFound } from './upload';
import {
  assertLooksLikeVideo,
  assertSourceSize,
  validateProbe,
  type ValidatedSource,
  type ValidationLimits,
} from './validate';
import type { TrimRequest } from './trim';

export interface DownloadedSource {
  path: string;
  sizeBytes: number;
  contentType?: string;
}

export function sourceExtension(sourceKey: string): string {
  const ext = path.extname(sourceKey).slice(1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : 'bin';
}

/**
 * Checks the object's size before downloading (so oversized or empty uploads are rejected without
 * transferring them), verifies free space and downloads it into the job directory.
 * A missing object is retryable: the API may enqueue the job before a replicated store shows the upload.
 */
export async function downloadSource(
  storage: StorageProvider,
  sourceKey: string,
  workDir: string,
  limits: ValidationLimits,
  basename = 'source',
): Promise<DownloadedSource> {
  const head = await storage.head(sourceKey);
  if (!head.exists) {
    throw new TransientProcessingError(`Source object ${sourceKey} does not exist (yet)`);
  }
  assertSourceSize(head.sizeBytes, limits);
  await assertFreeSpace(workDir, head.sizeBytes * 3 + 64 * 1024 * 1024);

  const destination = path.join(workDir, `${basename}.${sourceExtension(sourceKey)}`);
  try {
    await storage.download(sourceKey, destination);
  } catch (err) {
    if (isStorageNotFound(err)) {
      throw new TransientProcessingError(`Source object ${sourceKey} vanished during download`, {
        cause: err,
      });
    }
    throw err;
  }
  return { path: destination, sizeBytes: head.sizeBytes, contentType: head.contentType };
}

export interface InspectedVideo {
  download: DownloadedSource;
  sniff: SniffResult;
  probe: ProbeResult;
  source: ValidatedSource;
}

/** download → magic-byte sniff → ffprobe → validation (+ trim) → decode check. */
export async function inspectVideoSource(
  sourceKey: string,
  deps: Pick<PipelineDeps, 'storage' | 'ffmpeg' | 'signal' | 'workDir' | 'onProgress'>,
  limits: ValidationLimits,
  trim: TrimRequest = {},
): Promise<InspectedVideo> {
  deps.onProgress?.('download', 0);
  const download = await downloadSource(deps.storage, sourceKey, deps.workDir, limits);
  deps.onProgress?.('download', 1);

  deps.onProgress?.('probe', 0);
  const sniff = await sniffFile(download.path);
  assertLooksLikeVideo(sniff);
  const probe = await probeFile(download.path, {
    ffprobePath: deps.ffmpeg.ffprobePath,
    timeoutMs: 60_000,
    signal: deps.signal,
  });
  const source = validateProbe(probe, download.sizeBytes, limits, trim);
  await decodeCheck(
    download.path,
    source.video.index,
    deps.ffmpeg,
    deps.signal,
    source.clip.startSec,
  );
  deps.onProgress?.('probe', 1);
  return { download, sniff, probe, source };
}
