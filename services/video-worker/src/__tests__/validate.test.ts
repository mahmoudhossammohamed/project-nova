import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FailureReason, PermanentProcessingError } from '../errors';
import { parseProbeOutput, type ProbeResult } from '../ffmpeg/probe';
import { sniffBuffer } from '../pipeline/sniff';
import { assertLooksLikeVideo, displayDimensions, validateProbe } from '../pipeline/validate';

const LIMITS = { maxVideoSeconds: 60, maxVideoBytes: 100 * 1024 * 1024 };

const probe = (
  overrides: Partial<ProbeResult> = {},
  video: Partial<NonNullable<ProbeResult['video']>> | null = {},
): ProbeResult => ({
  formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
  durationSec: 10,
  sizeBytes: 1000,
  bitRate: 1000,
  streamCount: 2,
  audio: { index: 1, codec: 'aac', channels: 2, sampleRate: 48000, durationSec: 10 },
  video:
    video === null
      ? null
      : {
          index: 0,
          codec: 'h264',
          width: 1280,
          height: 720,
          sarNum: 1,
          sarDen: 1,
          rotation: 0,
          fps: 30,
          durationSec: 10,
          interlaced: false,
          attachedPicture: false,
          ...video,
        },
  ...overrides,
});

const reasonOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    if (err instanceof PermanentProcessingError) return err.reason;
    throw err;
  }
  return 'OK';
};

describe('sniffBuffer', () => {
  const ftyp = (brand: string): Buffer =>
    Buffer.concat([
      Buffer.from([0, 0, 0, 24]),
      Buffer.from(`ftyp${brand}`, 'latin1'),
      Buffer.alloc(12),
    ]);

  it('recognises common video containers', () => {
    assert.equal(sniffBuffer(ftyp('isom')).kind, 'video-container');
    assert.equal(sniffBuffer(ftyp('qt  ')).label, 'quicktime');
    assert.equal(sniffBuffer(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0])).label, 'matroska');
    assert.equal(sniffBuffer(Buffer.from('RIFF\0\0\0\0AVI LIST')).label, 'avi');
    const ts = Buffer.alloc(400);
    ts[0] = 0x47;
    ts[188] = 0x47;
    assert.equal(sniffBuffer(ts).label, 'mpeg-ts');
  });

  it('flags images, including HEIC/AVIF brands', () => {
    assert.equal(sniffBuffer(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])).label, 'jpeg');
    assert.equal(
      sniffBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])).label,
      'png',
    );
    assert.equal(sniffBuffer(Buffer.from('GIF89a......')).kind, 'image');
    assert.equal(sniffBuffer(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')).kind, 'image');
    assert.equal(sniffBuffer(ftyp('heic')).kind, 'image');
    assert.equal(sniffBuffer(ftyp('avif')).kind, 'image');
  });

  it('rejects playlists, concat scripts and plain text', () => {
    assert.equal(
      sniffBuffer(Buffer.from('#EXTM3U\n#EXT-X-VERSION:3\nfile:///etc/passwd')).kind,
      'text',
    );
    assert.equal(sniffBuffer(Buffer.from("ffconcat version 1.0\nfile '/etc/passwd'")).kind, 'text');
    assert.equal(sniffBuffer(Buffer.from('hello world')).kind, 'text');
    assert.equal(
      sniffBuffer(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')).kind,
      'text',
    );
  });

  it('classifies random bytes as unknown and maps kinds to failure reasons', () => {
    assert.equal(
      sniffBuffer(Buffer.from([0x00, 0x9f, 0x92, 0x96, 0x01, 0x02, 0x03, 0xfe])).kind,
      'unknown',
    );
    assert.equal(
      reasonOf(() => assertLooksLikeVideo({ kind: 'image', label: 'png' })),
      FailureReason.NOT_A_VIDEO,
    );
    assert.equal(
      reasonOf(() => assertLooksLikeVideo({ kind: 'text', label: 'text' })),
      FailureReason.UNSUPPORTED_FORMAT,
    );
    assert.equal(
      reasonOf(() => assertLooksLikeVideo({ kind: 'unknown', label: 'unknown' })),
      FailureReason.UNSUPPORTED_FORMAT,
    );
    assert.equal(
      reasonOf(() => assertLooksLikeVideo({ kind: 'video-container', label: 'mp4' })),
      'OK',
    );
  });
});

describe('validateProbe', () => {
  it('accepts a normal video and reports display dimensions', () => {
    const result = validateProbe(probe(), 1000, LIMITS);
    assert.equal(result.displayWidth, 1280);
    assert.equal(result.displayHeight, 720);
    assert.equal(result.hasAudio, true);
    assert.deepEqual(result.clip, { startSec: 0, durationSec: 10, trimmed: false });
  });

  it('rejects empty and oversized files', () => {
    assert.equal(
      reasonOf(() => validateProbe(probe(), 0, LIMITS)),
      FailureReason.SOURCE_EMPTY,
    );
    assert.equal(
      reasonOf(() => validateProbe(probe(), LIMITS.maxVideoBytes + 1, LIMITS)),
      FailureReason.SOURCE_TOO_LARGE,
    );
  });

  it('rejects images, audio-only files and missing streams', () => {
    assert.equal(
      reasonOf(() => validateProbe(probe({ formatName: 'png_pipe' }), 1000, LIMITS)),
      FailureReason.UNSUPPORTED_FORMAT,
    );
    assert.equal(
      reasonOf(() => validateProbe(probe({ formatName: 'image2' }), 1000, LIMITS)),
      FailureReason.UNSUPPORTED_FORMAT,
    );
    assert.equal(
      reasonOf(() => validateProbe(probe({}, null), 1000, LIMITS)),
      FailureReason.NO_VIDEO_STREAM,
    );
    assert.equal(
      reasonOf(() => validateProbe(probe({ audio: null }, null), 1000, LIMITS)),
      FailureReason.NO_VIDEO_STREAM,
    );
  });

  it('rejects playlist-like and concat demuxers even if magic bytes passed', () => {
    for (const formatName of ['hls', 'applehttp', 'concat', 'sdp', 'rtsp', 'lavfi']) {
      assert.equal(
        reasonOf(() => validateProbe(probe({ formatName }), 1000, LIMITS)),
        FailureReason.UNSUPPORTED_FORMAT,
        formatName,
      );
    }
  });

  it('enforces the codec allow-list', () => {
    assert.equal(
      reasonOf(() => validateProbe(probe({}, { codec: 'wmv3' }), 1000, LIMITS)),
      FailureReason.UNSUPPORTED_CODEC,
    );
    for (const codec of ['h264', 'hevc', 'vp9', 'av1']) {
      assert.equal(
        reasonOf(() => validateProbe(probe({}, { codec }), 1000, LIMITS)),
        'OK',
        codec,
      );
    }
  });

  it('validates dimensions', () => {
    assert.equal(
      reasonOf(() => validateProbe(probe({}, { width: 8, height: 8 }), 1000, LIMITS)),
      FailureReason.INVALID_DIMENSIONS,
    );
    assert.equal(
      reasonOf(() => validateProbe(probe({}, { width: 0, height: 720 }), 1000, LIMITS)),
      FailureReason.INVALID_DIMENSIONS,
    );
    assert.equal(
      reasonOf(() => validateProbe(probe({}, { width: 16000, height: 720 }), 1000, LIMITS)),
      FailureReason.INVALID_DIMENSIONS,
    );
    assert.equal(
      reasonOf(() => validateProbe(probe({}, { width: 8000, height: 7000 }), 1000, LIMITS)),
      FailureReason.INVALID_DIMENSIONS,
    );
    assert.equal(
      reasonOf(() => validateProbe(probe({}, { width: 160, height: 90 }), 1000, LIMITS)),
      'OK',
    );
  });

  it('validates duration (unknown, too short, too long) against the limit', () => {
    assert.equal(
      reasonOf(() =>
        validateProbe(probe({ durationSec: null }, { durationSec: null }), 1000, LIMITS),
      ),
      FailureReason.DURATION_UNKNOWN,
    );
    assert.equal(
      reasonOf(() => validateProbe(probe({ durationSec: 0 }, { durationSec: null }), 1000, LIMITS)),
      FailureReason.DURATION_UNKNOWN,
    );
    assert.equal(
      reasonOf(() => validateProbe(probe({ durationSec: 0.3 }), 1000, LIMITS)),
      FailureReason.TOO_SHORT,
    );
    assert.equal(
      reasonOf(() => validateProbe(probe({ durationSec: 61 }), 1000, LIMITS)),
      FailureReason.TOO_LONG,
    );
    assert.equal(
      reasonOf(() => validateProbe(probe({ durationSec: 0.6 }), 1000, LIMITS)),
      'OK',
    );
  });

  it('applies the duration limit to the trimmed length, not the source length', () => {
    const long = probe({ durationSec: 300 });
    assert.equal(
      reasonOf(() => validateProbe(long, 1000, LIMITS)),
      FailureReason.TOO_LONG,
    );
    const trimmed = validateProbe(long, 1000, LIMITS, { trimStartMs: 10_000, trimEndMs: 40_000 });
    assert.equal(trimmed.clip.durationSec, 30);
    assert.equal(
      reasonOf(() => validateProbe(long, 1000, LIMITS, { trimStartMs: 0, trimEndMs: 120_000 })),
      FailureReason.TOO_LONG,
    );
    assert.equal(
      reasonOf(() =>
        validateProbe(
          probe({ durationSec: 4 * 3600 }),
          1000,
          { ...LIMITS, maxVideoSeconds: 10_000_000 },
          { trimStartMs: 0, trimEndMs: 20_000 },
        ),
      ),
      FailureReason.TOO_LONG,
    );
  });

  it('propagates INVALID_TRIM', () => {
    assert.equal(
      reasonOf(() => validateProbe(probe(), 1000, LIMITS, { trimStartMs: 5000, trimEndMs: 5100 })),
      FailureReason.INVALID_TRIM,
    );
  });
});

describe('displayDimensions', () => {
  const v = (width: number, height: number, rotation: 0 | 90 | 180 | 270, sarNum = 1, sarDen = 1) =>
    probe({}, { width, height, rotation, sarNum, sarDen }).video!;

  it('swaps for 90/270° rotation and keeps 180°', () => {
    assert.deepEqual(displayDimensions(v(1920, 1080, 90)), { width: 1080, height: 1920 });
    assert.deepEqual(displayDimensions(v(1920, 1080, 270)), { width: 1080, height: 1920 });
    assert.deepEqual(displayDimensions(v(1920, 1080, 180)), { width: 1920, height: 1080 });
  });

  it('applies the sample aspect ratio (anamorphic)', () => {
    assert.deepEqual(displayDimensions(v(720, 576, 0, 16, 11)), { width: 1047, height: 576 });
    assert.deepEqual(displayDimensions(v(1440, 1080, 0, 4, 3)), { width: 1920, height: 1080 });
  });
});

describe('parseProbeOutput', () => {
  it('extracts streams, rotation (display matrix), fps and ignores cover art', () => {
    const parsed = parseProbeOutput({
      streams: [
        {
          index: 0,
          codec_type: 'video',
          codec_name: 'mjpeg',
          width: 500,
          height: 500,
          disposition: { attached_pic: 1 },
        },
        {
          index: 1,
          codec_type: 'video',
          codec_name: 'h264',
          profile: 'High',
          level: 40,
          width: 1920,
          height: 1080,
          sample_aspect_ratio: '1:1',
          r_frame_rate: '60/1',
          avg_frame_rate: '30000/1001',
          field_order: 'progressive',
          side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }],
        },
        { index: 2, codec_type: 'audio', codec_name: 'aac', channels: 2, sample_rate: '44100' },
      ],
      format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '12.5', size: '12345' },
    });
    assert.equal(parsed.video?.index, 1);
    assert.equal(parsed.video?.rotation, 90);
    assert.ok(Math.abs((parsed.video?.fps ?? 0) - 29.97) < 0.01);
    assert.equal(parsed.video?.interlaced, false);
    assert.equal(parsed.audio?.codec, 'aac');
    assert.equal(parsed.durationSec, 12.5);
  });

  it('handles empty/N/A data and legacy rotate tags', () => {
    const parsed = parseProbeOutput({
      streams: [
        {
          index: 0,
          codec_type: 'video',
          codec_name: 'h264',
          width: 10,
          height: 10,
          duration: 'N/A',
          tags: { rotate: '270' },
        },
      ],
      format: { duration: 'N/A' },
    });
    assert.equal(parsed.durationSec, null);
    assert.equal(parsed.video?.rotation, 270);
    assert.equal(parseProbeOutput({}).video, null);
  });
});
