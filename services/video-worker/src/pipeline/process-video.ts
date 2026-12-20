import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type {
  ProcessVideoJobData,
  VideoProcessingResult,
  VideoRendition,
} from '@nova/shared-contracts';
import { storageKeys } from '@nova/shared-contracts';
import { CACHE_CONTROL, contentTypeFromKey, normalizeContentType } from '@nova/storage';
import { PermanentProcessingError, errorMessage } from '../errors';
import { probeFile, type ProbeResult } from '../ffmpeg/probe';
import {
  assertEncodedDuration,
  buildMasterPlaylist,
  codecsString,
  packageHlsRendition,
  type HlsRendition,
  type MasterVariant,
} from './hls';
import { pickMp4Rung, planFrameRate, planLadder, type Rung } from './ladder';
import { inspectVideoSource } from './source';
import type { SniffResult } from './sniff';
import { extractThumbnail, normalizeCoverImage } from './thumbnail';
import { encodeRung } from './transcode';
import { resolveCoverOffset } from './trim';
import type { PipelineDeps, Stage } from './types';
import { uploadAll, isStorageNotFound, type UploadItem } from './upload';

export const THUMBNAIL_CACHE_CONTROL = 'public, max-age=86400';

const SOURCE_MIME_BY_SNIFF: Record<string, string> = {
  mp4: 'video/mp4',
  quicktime: 'video/quicktime',
  matroska: 'video/x-matroska',
  avi: 'video/x-msvideo',
  ogg: 'video/ogg',
  flv: 'video/x-flv',
  asf: 'video/x-ms-asf',
  'mpeg-ts': 'video/mp2t',
  'mpeg-ps': 'video/mpeg',
};

export type ReadyVideoResult = VideoProcessingResult & {
  status: 'READY';
  hlsMasterKey: string;
  mp4Key: string;
  thumbnailKey: string;
  durationMs: number;
  width: number;
  height: number;
  sizeBytes: number;
  renditions: VideoRendition[];
};

/** Deletes every derived output of a video (never the source or a user supplied cover). */
export async function cleanupVideoOutputs(
  storage: PipelineDeps['storage'],
  videoId: string,
): Promise<void> {
  const prefix = storageKeys.videoPrefix(videoId);
  await storage.deletePrefix(`${prefix}hls/`);
  await storage.deletePrefix(`${prefix}mp4/`);
  await storage.delete(storageKeys.videoThumbnail(videoId));
}

interface EncodedRung {
  rung: Rung;
  encodedPath: string;
  probe: ProbeResult;
  hls: HlsRendition;
}

/**
 * Runs the whole pipeline for one video: download → probe → validate → trim → thumbnail → ladder
 * encode → HLS + MP4 packaging → upload. Throws {@link PermanentProcessingError} for bad input and
 * {@link TransientProcessingError} (or any other error) for infrastructure problems. Partially uploaded
 * outputs are removed on failure.
 */
export async function processVideo(
  job: ProcessVideoJobData,
  deps: PipelineDeps,
): Promise<ReadyVideoResult> {
  try {
    return await runPipeline(job, deps);
  } catch (err) {
    await cleanupVideoOutputs(deps.storage, job.videoId).catch((cleanupErr: unknown) => {
      deps.logger.warn(
        { err: errorMessage(cleanupErr), videoId: job.videoId },
        'failed to clean partial outputs',
      );
    });
    throw err;
  }
}

async function runPipeline(
  job: ProcessVideoJobData,
  deps: PipelineDeps,
): Promise<ReadyVideoResult> {
  const { storage, ffmpeg, limits, logger, signal, workDir } = deps;
  const report = (stage: Stage, fraction: number): void => deps.onProgress?.(stage, fraction);
  const videoId = job.videoId;
  const log = logger.child({ videoId });
  const maxSeconds = Math.min(
    job.maxDurationSeconds ?? limits.maxVideoSeconds,
    limits.maxVideoSeconds,
  );
  const effectiveLimits = { maxVideoSeconds: maxSeconds, maxVideoBytes: limits.maxVideoBytes };

  const { download, sniff, probe, source } = await inspectVideoSource(
    job.sourceKey,
    deps,
    effectiveLimits,
    {
      trimStartMs: job.trimStartMs,
      trimEndMs: job.trimEndMs,
    },
  );
  const sourcePath = download.path;
  log.info(
    {
      codec: source.video.codec,
      width: source.displayWidth,
      height: source.displayHeight,
      fps: source.video.fps,
      durationSec: source.sourceDurationSec,
      clip: source.clip,
      audio: source.hasAudio,
    },
    'source validated',
  );

  // ── stale outputs from an earlier attempt ───────────────────────────────────
  await cleanupVideoOutputs(storage, videoId);

  // ── thumbnail ───────────────────────────────────────────────────────────────
  report('thumbnail', 0);
  const thumbPath = path.join(workDir, 'thumb.jpg');
  let coverReady = false;
  if (job.customCoverKey) {
    try {
      const coverSource = path.join(workDir, 'cover-source');
      await storage.download(job.customCoverKey, coverSource);
      await normalizeCoverImage(coverSource, thumbPath);
      coverReady = true;
    } catch (err) {
      if (!(err instanceof PermanentProcessingError) && !isStorageNotFound(err)) throw err;
      log.warn(
        { err: errorMessage(err), customCoverKey: job.customCoverKey },
        'custom cover unusable; using a video frame',
      );
    }
  }
  if (!coverReady) {
    const offset = resolveCoverOffset(source.clip, job.coverTimeMs);
    await extractThumbnail(
      {
        sourcePath,
        outputPath: thumbPath,
        videoStreamIndex: source.video.index,
        atSec: source.clip.startSec + offset,
        displayWidth: source.displayWidth,
        displayHeight: source.displayHeight,
      },
      ffmpeg,
      signal,
    );
  }
  report('thumbnail', 1);

  // ── transcode ladder ────────────────────────────────────────────────────────
  const rungs = planLadder(source.displayWidth, source.displayHeight);
  const fps = planFrameRate(source.video.fps);
  const encDir = path.join(workDir, 'enc');
  await fs.mkdir(encDir, { recursive: true });
  const weights = rungs.map((r) => r.width * r.height);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const encoded: Array<Omit<EncodedRung, 'hls'>> = [];
  let doneWeight = 0;
  for (const [i, rung] of rungs.entries()) {
    report('transcode', doneWeight / totalWeight);
    const encodedPath = path.join(encDir, `${rung.name}.mp4`);
    log.info({ rung: rung.name, width: rung.width, height: rung.height }, 'encoding rendition');
    await encodeRung(
      {
        sourcePath,
        outputPath: encodedPath,
        videoStreamIndex: source.video.index,
        audioStreamIndex: source.hasAudio ? (probe.audio?.index ?? null) : null,
        rung,
        fps,
        interlaced: source.video.interlaced,
        startSec: source.clip.startSec,
        durationSec: source.clip.durationSec,
      },
      ffmpeg,
      {
        signal,
        onProgress: (f) => report('transcode', (doneWeight + weights[i] * f) / totalWeight),
      },
    );
    const encodedProbe = await probeFile(encodedPath, {
      ffprobePath: ffmpeg.ffprobePath,
      timeoutMs: 60_000,
      signal,
    });
    assertEncodedDuration(encodedProbe.durationSec, source.clip.durationSec);
    encoded.push({ rung, encodedPath, probe: encodedProbe });
    doneWeight += weights[i];
  }
  report('transcode', 1);

  // ── HLS packaging ───────────────────────────────────────────────────────────
  report('package', 0);
  const hlsRoot = path.join(workDir, 'hls');
  const packaged: EncodedRung[] = [];
  for (const [i, item] of encoded.entries()) {
    const hls = await packageHlsRendition(
      item.encodedPath,
      path.join(hlsRoot, item.rung.name),
      ffmpeg,
      signal,
    );
    packaged.push({ ...item, hls });
    report('package', (i + 1) / encoded.length);
  }
  const variants: MasterVariant[] = packaged.map((p) => ({
    uri: `${p.rung.name}/index.m3u8`,
    bandwidth: p.hls.peakBitrate,
    averageBandwidth: p.hls.averageBitrate,
    width: p.rung.width,
    height: p.rung.height,
    frameRate: p.probe.video?.fps ?? fps.value,
    codecs: codecsString(p.probe),
  }));
  const masterPath = path.join(hlsRoot, 'master.m3u8');
  await fs.writeFile(masterPath, buildMasterPlaylist(variants), 'utf8');

  // ── upload ──────────────────────────────────────────────────────────────────
  report('upload', 0);
  const mp4Rung = pickMp4Rung(rungs);
  const stat = async (file: string): Promise<number> => (await fs.stat(file)).size;
  const items: UploadItem[] = [];
  const renditions: VideoRendition[] = [];
  let totalBytes = 0;

  const add = async (
    key: string,
    filePath: string,
    contentType: string,
    cacheControl: string,
  ): Promise<number> => {
    const sizeBytes = await stat(filePath);
    items.push({ key, filePath, contentType, cacheControl, sizeBytes });
    totalBytes += sizeBytes;
    return sizeBytes;
  };

  for (const p of packaged) {
    const playlistKey = storageKeys.videoHlsPlaylist(videoId, p.rung.name);
    let renditionBytes = await add(
      playlistKey,
      p.hls.playlistPath,
      contentTypeFromKey('x.m3u8'),
      CACHE_CONTROL.playlist,
    );
    const segmentPrefix = playlistKey.slice(0, playlistKey.lastIndexOf('/') + 1);
    for (const seg of p.hls.segments) {
      renditionBytes += await add(
        `${segmentPrefix}${seg.file}`,
        path.join(p.hls.dir, seg.file),
        'video/mp2t',
        CACHE_CONTROL.immutable,
      );
    }
    let mp4Key: string | undefined;
    if (p.rung.name === mp4Rung.name) {
      mp4Key = storageKeys.videoMp4(videoId, p.rung.name);
      renditionBytes += await add(mp4Key, p.encodedPath, 'video/mp4', CACHE_CONTROL.immutable);
    }
    renditions.push({
      name: p.rung.name,
      width: p.rung.width,
      height: p.rung.height,
      bitrateKbps: Math.round(p.hls.peakBitrate / 1000),
      playlistKey,
      ...(mp4Key ? { mp4Key } : {}),
      sizeBytes: renditionBytes,
    });
  }
  const hlsMasterKey = storageKeys.videoHlsMaster(videoId);
  const thumbnailKey = storageKeys.videoThumbnail(videoId);
  await add(hlsMasterKey, masterPath, contentTypeFromKey('x.m3u8'), CACHE_CONTROL.playlist);
  await add(thumbnailKey, thumbPath, 'image/jpeg', THUMBNAIL_CACHE_CONTROL);

  await uploadAll(storage, items, {
    signal,
    onProgress: (done, total) => report('upload', total > 0 ? done / total : 1),
  });
  report('upload', 1);

  const top = packaged[packaged.length - 1];
  const result: ReadyVideoResult = {
    status: 'READY',
    durationMs: Math.round((top.probe.durationSec ?? source.clip.durationSec) * 1000),
    width: top.rung.width,
    height: top.rung.height,
    sizeBytes: totalBytes,
    mimeType: sourceMimeType(download.contentType, sniff),
    hlsMasterKey,
    mp4Key: storageKeys.videoMp4(videoId, mp4Rung.name),
    thumbnailKey,
    renditions,
  };
  log.info(
    { renditions: renditions.map((r) => r.name), sizeBytes: totalBytes, objects: items.length },
    'video processed',
  );
  return result;
}

function sourceMimeType(headContentType: string | undefined, sniff: SniffResult): string {
  const declared = normalizeContentType(headContentType);
  if (declared.startsWith('video/')) return declared;
  return SOURCE_MIME_BY_SNIFF[sniff.label] ?? 'video/mp4';
}
