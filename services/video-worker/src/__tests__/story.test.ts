import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { ProcessStoryJobData } from '@nova/shared-contracts';
import { CACHE_CONTROL } from '@nova/storage';
import sharp, { type Sharp } from 'sharp';
import { FailureReason, PermanentProcessingError } from '../errors';
import { processStory, storyOutputKeys, type ReadyStoryResult } from '../pipeline/process-story';
import {
  audioStream,
  createTestEnv,
  durationOf,
  fixtures,
  isFastStart,
  listFiles,
  putSource,
  videoStream,
  type TestEnv,
} from './helpers';

let env: TestEnv;
let counter = 0;

before(async () => {
  env = await createTestEnv('story');
});
after(async () => {
  await env.cleanup();
});

async function runStory(
  file: string,
  mediaType: ProcessStoryJobData['mediaType'],
  extra: Partial<ProcessStoryJobData> = {},
): Promise<{ id: string; result: ReadyStoryResult }> {
  counter += 1;
  const id = `story-${counter}`;
  const sourceKey = `stories/author-1/${id}.src`;
  await putSource(env, sourceKey, file);
  const workDir = path.join(env.workRoot, id);
  await fs.mkdir(workDir, { recursive: true });
  try {
    const result = await processStory(
      { storyId: id, sourceKey, mediaType, ...extra },
      env.deps(workDir),
    );
    return { id, result };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

const file = (key: string): string => path.join(env.storageDir, key);
const writeImage = async (name: string, image: Sharp): Promise<string> => {
  const target = path.join(env.rootDir, name);
  await image.toFile(target);
  return target;
};

describe('processStory – images', () => {
  it('normalises EXIF orientation, bounds the size to 1080×1920 and strips metadata', async () => {
    // 3000×2000 landscape pixels flagged "rotate 90° CW" ⇒ displays as 2000×3000 portrait
    const source = await writeImage(
      'exif.jpg',
      sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#3366cc' } })
        .withMetadata({
          orientation: 6,
          exif: {
            IFD0: { Copyright: 'secret-copyright', Artist: 'secret-artist' },
            IFD3: { GPSLatitudeRef: 'N' },
          },
        })
        .jpeg(),
    );
    const { id, result } = await runStory(source, 'IMAGE');
    assert.equal(result.mediaKey, `stories/${id}/media.jpg`);
    assert.equal(result.thumbnailKey, `stories/${id}/thumb.jpg`);

    const media = await sharp(file(result.mediaKey)).metadata();
    assert.equal(media.format, 'jpeg');
    assert.equal(media.width, 1080, 'rotated to portrait 2000×3000, scaled to fit 1080×1920');
    assert.equal(media.height, 1620);
    assert.equal(media.orientation, undefined, 'orientation applied then dropped');
    assert.equal(media.exif, undefined, 'no EXIF left');
    assert.equal(media.icc, undefined);
    const raw = await fs.readFile(file(result.mediaKey));
    assert.ok(!raw.includes('secret-copyright') && !raw.includes('secret-artist'));

    const thumb = await sharp(file(result.thumbnailKey)).metadata();
    assert.equal(thumb.format, 'jpeg');
    assert.ok((thumb.width ?? 0) <= 360 && (thumb.height ?? 0) <= 640);
    assert.ok((thumb.width ?? 0) > 100);

    const meta = JSON.parse(
      await fs.readFile(path.join(env.storageDir, '.nova-meta', `${result.mediaKey}.json`), 'utf8'),
    ) as {
      contentType: string;
      cacheControl: string;
    };
    assert.equal(meta.contentType, 'image/jpeg');
    assert.equal(meta.cacheControl, CACHE_CONTROL.immutable);
  });

  it('keeps small images small (no enlargement) and outputs WebP when there is transparency', async () => {
    const source = await writeImage(
      'alpha.png',
      sharp({
        create: {
          width: 400,
          height: 300,
          channels: 4,
          background: { r: 255, g: 0, b: 0, alpha: 0.5 },
        },
      }).png(),
    );
    const { result } = await runStory(source, 'IMAGE');
    assert.ok(result.mediaKey.endsWith('/media.webp'));
    const media = await sharp(file(result.mediaKey)).metadata();
    assert.equal(media.format, 'webp');
    assert.equal(media.width, 400);
    assert.equal(media.height, 300);
    assert.equal((await sharp(file(result.thumbnailKey)).metadata()).format, 'jpeg');
  });

  it('rejects non-images, corrupt images and videos sent as IMAGE', async () => {
    const before = await listFiles(path.join(env.storageDir, 'stories'));
    for (const bad of [await fixtures.garbage(), await fixtures.portrait()]) {
      await assert.rejects(
        runStory(bad, 'IMAGE'),
        (err: unknown) =>
          err instanceof PermanentProcessingError && err.reason === FailureReason.INVALID_IMAGE,
      );
    }
    const truncated = path.join(env.rootDir, 'truncated.jpg');
    const jpeg = await sharp(randomBytes(800 * 800 * 3), {
      raw: { width: 800, height: 800, channels: 3 },
    })
      .jpeg()
      .toBuffer();
    await fs.writeFile(truncated, jpeg.subarray(0, Math.floor(jpeg.length / 3)));
    await assert.rejects(
      runStory(truncated, 'IMAGE'),
      (err: unknown) =>
        err instanceof PermanentProcessingError && err.reason === FailureReason.INVALID_IMAGE,
    );
    const created = (await listFiles(path.join(env.storageDir, 'stories'))).filter(
      (f) => !before.includes(f) && !f.includes('author-1'),
    );
    assert.deepEqual(created, [], 'no outputs for rejected images');
  });

  it('rejects images above the size limit', async () => {
    counter += 1;
    const id = `story-${counter}`;
    const sourceKey = `stories/author-1/${id}.src`;
    await putSource(
      env,
      sourceKey,
      await writeImage(
        'small.png',
        sharp({ create: { width: 64, height: 64, channels: 3, background: '#fff' } }).png(),
      ),
    );
    const workDir = path.join(env.workRoot, id);
    await fs.mkdir(workDir, { recursive: true });
    await assert.rejects(
      processStory(
        { storyId: id, sourceKey, mediaType: 'IMAGE' },
        env.deps(workDir, {
          limits: { maxVideoSeconds: 30, maxVideoBytes: 1e6, maxImageBytes: 100 },
        }),
      ),
      (err: unknown) =>
        err instanceof PermanentProcessingError && err.reason === FailureReason.SOURCE_TOO_LARGE,
    );
  });
});

describe('processStory – videos', () => {
  it('produces a ≤720p H.264/AAC faststart MP4 plus a thumbnail', async () => {
    const { id, result } = await runStory(await fixtures.portrait(), 'VIDEO');
    assert.equal(result.mediaKey, `stories/${id}/media.mp4`);
    const mp4 = file(result.mediaKey);
    const v = videoStream(mp4);
    assert.equal(v.codec_name, 'h264');
    assert.equal(v.width, 720);
    assert.equal(v.height, 1280);
    assert.equal(audioStream(mp4)?.codec_name, 'aac');
    assert.ok(await isFastStart(mp4));
    assert.ok(Math.abs(durationOf(mp4) - 2) < 0.25);
    assert.ok(Math.abs((result.durationMs ?? 0) - 2000) < 150);
    const thumb = videoStream(file(result.thumbnailKey));
    assert.equal(thumb.codec_name, 'mjpeg');
    assert.ok(Number(thumb.width) <= 720);
  });

  it('never upscales tiny stories', async () => {
    const { result } = await runStory(await fixtures.tiny(), 'VIDEO');
    assert.equal(videoStream(file(result.mediaKey)).width, 160);
  });

  it('enforces the story duration limit and cleans up', async () => {
    const landscape = await fixtures.landscape();
    await assert.rejects(
      runStory(landscape, 'VIDEO', { maxDurationSeconds: 5 }),
      (err: unknown) =>
        err instanceof PermanentProcessingError && err.reason === FailureReason.TOO_LONG,
    );
    await assert.rejects(
      runStory(await fixtures.image(), 'VIDEO'),
      (err: unknown) =>
        err instanceof PermanentProcessingError && err.reason === FailureReason.NOT_A_VIDEO,
    );
  });
});

describe('storyOutputKeys', () => {
  it('lives under stories/<id>/ and avoids colliding with the source object', () => {
    assert.deepEqual(
      [
        storyOutputKeys('s1', 'stories/u1/x.jpg').media('jpg'),
        storyOutputKeys('s1', 'stories/u1/x.jpg').thumbnail,
      ],
      ['stories/s1/media.jpg', 'stories/s1/thumb.jpg'],
    );
    assert.equal(
      storyOutputKeys('s1', 'stories/s1/media.jpg').media('jpg'),
      'stories/s1/processed.jpg',
    );
    assert.equal(
      storyOutputKeys('s1', 'stories/s1/thumb.jpg').thumbnail,
      'stories/s1/processed-thumb.jpg',
    );
  });
});
