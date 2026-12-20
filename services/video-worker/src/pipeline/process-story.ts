import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { ProcessStoryJobData, StoryProcessingResult } from '@nova/shared-contracts';
import { CACHE_CONTROL } from '@nova/storage';
import sharp, { type Sharp } from 'sharp';
import { AbortedError, FailureReason, PermanentProcessingError, errorMessage } from '../errors';
import { probeFile } from '../ffmpeg/probe';
import { assertEncodedDuration } from './hls';
import { pickMp4Rung, planFrameRate, planLadder } from './ladder';
import { downloadSource, inspectVideoSource } from './source';
import { sniffFile } from './sniff';
import { extractThumbnail } from './thumbnail';
import { encodeRung } from './transcode';
import { resolveCoverOffset } from './trim';
import { uploadAll, type UploadItem } from './upload';
import type { PipelineDeps, Stage } from './types';

export const STORY_MAX_VIDEO_SECONDS = 60;
export const STORY_MAX_WIDTH = 1080;
export const STORY_MAX_HEIGHT = 1920;
export const STORY_THUMB_WIDTH = 360;
export const STORY_THUMB_HEIGHT = 640;
const MAX_INPUT_PIXELS = 64_000_000;
const STORY_THUMB_CACHE = 'public, max-age=86400';
const SUPPORTED_IMAGE_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'tiff', 'avif']);

export type ReadyStoryResult = StoryProcessingResult & {
  status: 'READY';
  mediaKey: string;
  thumbnailKey: string;
};

export interface StoryKeys {
  media: (ext: string) => string;
  thumbnail: string;
}

/** Output keys under `stories/<storyId>/`; never collides with the uploaded source object. */
export function storyOutputKeys(storyId: string, sourceKey: string): StoryKeys {
  const base = `stories/${storyId}/`;
  const collides = sourceKey.startsWith(`${base}media.`) || sourceKey === `${base}thumb.jpg`;
  const name = collides ? 'processed' : 'media';
  return {
    media: (ext) => `${base}${name}.${ext}`,
    thumbnail: collides ? `${base}processed-thumb.jpg` : `${base}thumb.jpg`,
  };
}

export async function cleanupStoryOutputs(
  storage: PipelineDeps['storage'],
  storyId: string,
  sourceKey: string,
): Promise<void> {
  const keys = storyOutputKeys(storyId, sourceKey);
  for (const key of [keys.media('jpg'), keys.media('webp'), keys.media('mp4'), keys.thumbnail]) {
    if (key !== sourceKey) await storage.delete(key);
  }
}

/** Processes one story (IMAGE → JPEG/WebP + thumbnail, VIDEO → 720p MP4 + thumbnail). Cleans outputs on failure. */
export async function processStory(
  job: ProcessStoryJobData,
  deps: PipelineDeps,
): Promise<ReadyStoryResult> {
  try {
    return job.mediaType === 'IMAGE'
      ? await processStoryImage(job, deps)
      : await processStoryVideo(job, deps);
  } catch (err) {
    await cleanupStoryOutputs(deps.storage, job.storyId, job.sourceKey).catch(
      (cleanupErr: unknown) => {
        deps.logger.warn(
          { err: errorMessage(cleanupErr), storyId: job.storyId },
          'failed to clean partial story outputs',
        );
      },
    );
    throw err;
  }
}

async function processStoryImage(
  job: ProcessStoryJobData,
  deps: PipelineDeps,
): Promise<ReadyStoryResult> {
  const { storage, signal, workDir } = deps;
  const report = (stage: Stage, fraction: number): void => deps.onProgress?.(stage, fraction);
  const keys = storyOutputKeys(job.storyId, job.sourceKey);

  report('download', 0);
  const download = await downloadSource(storage, job.sourceKey, workDir, {
    maxVideoSeconds: STORY_MAX_VIDEO_SECONDS,
    maxVideoBytes: deps.limits.maxImageBytes,
  });
  report('download', 1);
  if (signal?.aborted) throw new AbortedError();

  const sniff = await sniffFile(download.path);
  if (sniff.kind !== 'image') {
    throw new PermanentProcessingError(
      FailureReason.INVALID_IMAGE,
      'The file is not a supported image.',
    );
  }

  const pipeline = (): Sharp =>
    sharp(download.path, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' });
  let hasAlpha: boolean;
  try {
    const meta = await pipeline().metadata();
    if (!meta.format || !SUPPORTED_IMAGE_FORMATS.has(meta.format)) {
      throw new Error(`unsupported format ${meta.format ?? 'unknown'}`);
    }
    hasAlpha = Boolean(meta.hasAlpha);
  } catch (err) {
    throw new PermanentProcessingError(
      FailureReason.INVALID_IMAGE,
      'The image is corrupted or in an unsupported format (use JPEG, PNG or WebP).',
      { cause: err },
    );
  }

  const ext = hasAlpha ? 'webp' : 'jpg';
  const mediaPath = path.join(workDir, `media.${ext}`);
  const thumbPath = path.join(workDir, 'thumb.jpg');
  try {
    // rotate() applies EXIF orientation; sharp drops all metadata (EXIF/GPS/XMP) unless asked to keep it.
    const base = pipeline().rotate();
    const media = base.clone().resize({
      width: STORY_MAX_WIDTH,
      height: STORY_MAX_HEIGHT,
      fit: 'inside',
      withoutEnlargement: true,
    });
    await (hasAlpha ? media.webp({ quality: 85 }) : media.jpeg({ quality: 85 })).toFile(mediaPath);
    await base
      .clone()
      .resize({
        width: STORY_THUMB_WIDTH,
        height: STORY_THUMB_HEIGHT,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: '#000000' })
      .jpeg({ quality: 80 })
      .toFile(thumbPath);
  } catch (err) {
    throw new PermanentProcessingError(
      FailureReason.INVALID_IMAGE,
      'The image could not be processed.',
      {
        cause: err,
      },
    );
  }

  report('upload', 0);
  const mediaKey = keys.media(ext);
  const items: UploadItem[] = [
    {
      key: mediaKey,
      filePath: mediaPath,
      contentType: hasAlpha ? 'image/webp' : 'image/jpeg',
      cacheControl: CACHE_CONTROL.immutable,
      sizeBytes: (await fs.stat(mediaPath)).size,
    },
    {
      key: keys.thumbnail,
      filePath: thumbPath,
      contentType: 'image/jpeg',
      cacheControl: STORY_THUMB_CACHE,
      sizeBytes: (await fs.stat(thumbPath)).size,
    },
  ];
  await uploadAll(storage, items, { signal });
  report('upload', 1);
  return {
    status: 'READY',
    mediaKey,
    thumbnailKey: keys.thumbnail,
  };
}

async function processStoryVideo(
  job: ProcessStoryJobData,
  deps: PipelineDeps,
): Promise<ReadyStoryResult> {
  const { storage, ffmpeg, signal, workDir, limits } = deps;
  const report = (stage: Stage, fraction: number): void => deps.onProgress?.(stage, fraction);
  const keys = storyOutputKeys(job.storyId, job.sourceKey);
  const maxSeconds = Math.min(
    job.maxDurationSeconds ?? STORY_MAX_VIDEO_SECONDS,
    STORY_MAX_VIDEO_SECONDS,
  );

  const { source, probe, download } = await inspectVideoSource(job.sourceKey, deps, {
    maxVideoSeconds: maxSeconds,
    maxVideoBytes: limits.maxVideoBytes,
  });

  const rung = pickMp4Rung(planLadder(source.displayWidth, source.displayHeight));
  const fps = planFrameRate(source.video.fps);
  const input = download.path;
  const encodedPath = path.join(workDir, `story-${rung.name}.mp4`);
  const thumbPath = path.join(workDir, 'thumb.jpg');

  report('thumbnail', 0);
  await extractThumbnail(
    {
      sourcePath: input,
      outputPath: thumbPath,
      videoStreamIndex: source.video.index,
      atSec: source.clip.startSec + resolveCoverOffset(source.clip, null),
      displayWidth: source.displayWidth,
      displayHeight: source.displayHeight,
    },
    ffmpeg,
    signal,
  );
  report('thumbnail', 1);

  report('transcode', 0);
  await encodeRung(
    {
      sourcePath: input,
      outputPath: encodedPath,
      videoStreamIndex: source.video.index,
      audioStreamIndex: source.hasAudio ? (probe.audio?.index ?? null) : null,
      rung,
      fps,
      interlaced: source.video.interlaced,
      startSec: 0,
      durationSec: source.clip.durationSec,
    },
    ffmpeg,
    { signal, onProgress: (f) => report('transcode', f) },
  );
  const encodedProbe = await probeFile(encodedPath, {
    ffprobePath: ffmpeg.ffprobePath,
    timeoutMs: 60_000,
    signal,
  });
  assertEncodedDuration(encodedProbe.durationSec, source.clip.durationSec);
  report('transcode', 1);

  report('upload', 0);
  const mediaKey = keys.media('mp4');
  const items: UploadItem[] = [
    {
      key: mediaKey,
      filePath: encodedPath,
      contentType: 'video/mp4',
      cacheControl: CACHE_CONTROL.immutable,
      sizeBytes: (await fs.stat(encodedPath)).size,
    },
    {
      key: keys.thumbnail,
      filePath: thumbPath,
      contentType: 'image/jpeg',
      cacheControl: STORY_THUMB_CACHE,
      sizeBytes: (await fs.stat(thumbPath)).size,
    },
  ];
  await uploadAll(storage, items, { signal });
  report('upload', 1);
  return {
    status: 'READY',
    mediaKey,
    thumbnailKey: keys.thumbnail,
    durationMs: Math.round((encodedProbe.durationSec ?? source.clip.durationSec) * 1000),
  };
}
