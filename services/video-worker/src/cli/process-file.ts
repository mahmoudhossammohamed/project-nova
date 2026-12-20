import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import { storageKeys, type ProcessVideoJobData } from '@nova/shared-contracts';
import { LocalStorageProvider } from '@nova/storage';
import { createLogger } from '../logger';
import type { FfmpegConfig, LimitsConfig } from '../config';
import { PermanentProcessingError } from '../errors';
import { processVideo } from '../pipeline/process-video';
import { sourceExtension } from '../pipeline/source';
import { withWorkDir } from '../work-dir';

const USAGE = `Usage: npm run process:file -- <input> [options]

Runs the production video pipeline (validate → trim → thumbnail → ladder → HLS + MP4) on a local file,
using a local storage directory instead of S3/Redis/API.

Options:
  --out <dir>          Output directory (default: ./nova-out-<id>); contains videos/<id>/...
  --trim-start <ms>    Trim start on the source timeline
  --trim-end <ms>      Trim end on the source timeline
  --cover-time <ms>    Thumbnail position on the source timeline
  --cover <file>       Custom cover image
  --max-seconds <n>    Maximum clip length (default 180)
  --max-mb <n>         Maximum file size (default 300)
  --preset <name>      x264 preset (default veryfast)
  --ffmpeg <path>      FFmpeg binary (default: ffmpeg)    --ffprobe <path>  ffprobe binary
  --quiet              Only print the result JSON
`;

function toMs(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0)
    throw new Error(`--${name} must be a non-negative number (milliseconds)`);
  return n;
}

async function listTree(root: string, dir = root, depth = 0): Promise<string[]> {
  const lines: string[] = [];
  const entries = (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const entry of entries) {
    if (entry.name.startsWith('.nova-')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      lines.push(`${'  '.repeat(depth)}${entry.name}/`);
      lines.push(...(await listTree(root, full, depth + 1)));
    } else {
      const { size } = await fs.stat(full);
      lines.push(`${'  '.repeat(depth)}${entry.name}  (${(size / 1024).toFixed(1)} KiB)`);
    }
  }
  return lines;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      'trim-start': { type: 'string' },
      'trim-end': { type: 'string' },
      'cover-time': { type: 'string' },
      cover: { type: 'string' },
      'max-seconds': { type: 'string' },
      'max-mb': { type: 'string' },
      preset: { type: 'string' },
      ffmpeg: { type: 'string' },
      ffprobe: { type: 'string' },
      quiet: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || positionals.length !== 1) {
    process.stdout.write(USAGE);
    return values.help ? 0 : 2;
  }

  // `npm run -w` starts in the workspace dir; INIT_CWD is where the user typed the command.
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const input = path.resolve(cwd, positionals[0]);
  await fs.access(input).catch(() => {
    throw new Error(`Input file not found: ${input}`);
  });
  const videoId = randomUUID();
  const outDir = path.resolve(cwd, values.out ?? `nova-out-${videoId.slice(0, 8)}`);
  await fs.mkdir(outDir, { recursive: true });

  const storage = new LocalStorageProvider({
    provider: 'local',
    rootDir: outDir,
    apiPublicUrl: 'http://localhost:3000',
    signingSecret: 'process-file-cli-not-a-secret-0000000000',
  });
  const sourceKey = storageKeys.videoSource(videoId, sourceExtension(input));
  await storage.upload(sourceKey, input, 'application/octet-stream');
  let customCoverKey: string | undefined;
  if (values.cover) {
    customCoverKey = storageKeys.videoCover(videoId, path.extname(values.cover).slice(1) || 'jpg');
    await storage.upload(
      customCoverKey,
      path.resolve(cwd, values.cover),
      'application/octet-stream',
    );
  }

  const logger = createLogger(values.quiet ? 'silent' : 'info', 'production');
  const ffmpeg: FfmpegConfig = {
    ffmpegPath: values.ffmpeg ?? process.env.FFMPEG_PATH ?? 'ffmpeg',
    ffprobePath: values.ffprobe ?? process.env.FFPROBE_PATH ?? 'ffprobe',
    preset: values.preset ?? process.env.FFMPEG_PRESET ?? 'veryfast',
    threads: 0,
    timeoutMs: 30 * 60 * 1000,
  };
  const limits: LimitsConfig = {
    maxVideoSeconds: Number(values['max-seconds'] ?? process.env.UPLOAD_MAX_VIDEO_SECONDS ?? 180),
    maxVideoBytes: Number(values['max-mb'] ?? process.env.UPLOAD_MAX_VIDEO_MB ?? 300) * 1024 * 1024,
    maxImageBytes: 10 * 1024 * 1024,
  };
  const job: ProcessVideoJobData = {
    videoId,
    sourceKey,
    trimStartMs: toMs(values['trim-start'], 'trim-start'),
    trimEndMs: toMs(values['trim-end'], 'trim-end'),
    coverTimeMs: toMs(values['cover-time'], 'cover-time'),
    customCoverKey,
  };

  let lastStage = '';
  try {
    const workRoot = path.join(outDir, '.nova-work');
    const result = await withWorkDir(workRoot, 'cli', (workDir) =>
      processVideo(job, {
        storage,
        ffmpeg,
        limits,
        logger,
        workDir,
        onProgress: (stage, fraction) => {
          if (!values.quiet && stage !== lastStage) {
            lastStage = stage;
            process.stderr.write(`[${stage}] ${Math.round(fraction * 100)}%\n`);
          }
        },
      }),
    ).finally(() => fs.rm(workRoot, { recursive: true, force: true }));
    process.stdout.write(`${JSON.stringify({ outDir, ...result }, null, 2)}\n`);
    if (!values.quiet) {
      process.stderr.write(`\nOutput tree (${path.join(outDir, 'videos', videoId)}):\n`);
      process.stderr.write(
        `${(await listTree(path.join(outDir, 'videos', videoId))).join('\n')}\n`,
      );
    }
    return 0;
  } catch (err) {
    if (err instanceof PermanentProcessingError) {
      process.stdout.write(
        `${JSON.stringify({ status: 'FAILED', reason: err.reason, error: err.userMessage }, null, 2)}\n`,
      );
      return 1;
    }
    throw err;
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  },
);
