import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FailureReason, PermanentProcessingError } from '../errors';
import { pickMp4Rung, planFrameRate, planLadder } from '../pipeline/ladder';
import { resolveClipRange, resolveCoverOffset } from '../pipeline/trim';

const reason = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (err) {
    return err instanceof PermanentProcessingError ? err.reason : `other:${String(err)}`;
  }
  return undefined;
};

describe('planLadder', () => {
  const summary = (w: number, h: number): string[] =>
    planLadder(w, h).map((r) => `${r.name}:${r.width}x${r.height}`);

  it('builds 360/720/1080 for a 1080p landscape source', () => {
    assert.deepEqual(summary(1920, 1080), ['360p:640x360', '720p:1280x720', '1080p:1920x1080']);
  });

  it('is portrait aware (ladder keyed on the short side)', () => {
    assert.deepEqual(summary(1080, 1920), ['360p:360x640', '720p:720x1280', '1080p:1080x1920']);
  });

  it('never upscales and caps at 1080p for 4K sources', () => {
    assert.deepEqual(summary(3840, 2160), ['360p:640x360', '720p:1280x720', '1080p:1920x1080']);
    for (const r of planLadder(1280, 720)) assert.ok(Math.min(r.width, r.height) <= 720);
  });

  it('always returns at least one rung, even for tiny sources', () => {
    assert.deepEqual(summary(160, 90), ['90p:160x90']);
    assert.deepEqual(summary(90, 160), ['90p:90x160']);
    assert.deepEqual(summary(16, 16), ['16p:16x16']);
  });

  it('adds a native rung between standard rungs', () => {
    assert.deepEqual(summary(960, 540), ['360p:640x360', '540p:960x540']);
    assert.deepEqual(summary(640, 480), ['360p:480x360', '480p:640x480']);
  });

  it('does not add a native rung for sources close to a standard rung', () => {
    assert.deepEqual(summary(720, 400), ['360p:648x360']);
  });

  it('keeps all dimensions even, including odd sources', () => {
    for (const [w, h] of [
      [853, 481],
      [481, 853],
      [1279, 719],
      [333, 777],
    ]) {
      for (const r of planLadder(w, h)) {
        assert.equal(r.width % 2, 0, `${r.name} width ${r.width}`);
        assert.equal(r.height % 2, 0, `${r.name} height ${r.height}`);
        assert.ok(r.width <= w && r.height <= h, `${r.name} must not upscale ${w}x${h}`);
      }
    }
  });

  it('scales bitrate budgets with the rung and keeps them ordered', () => {
    const rungs = planLadder(1920, 1080);
    assert.deepEqual(
      rungs.map((r) => r.maxrateKbps),
      [900, 2800, 5500],
    );
    const tiny = planLadder(160, 90)[0];
    assert.ok(tiny.maxrateKbps >= 120 && tiny.maxrateKbps < 900);
  });

  it('picks the best rung ≤ 720p for the progressive MP4', () => {
    assert.equal(pickMp4Rung(planLadder(1920, 1080)).name, '720p');
    assert.equal(pickMp4Rung(planLadder(1080, 1920)).name, '720p');
    assert.equal(pickMp4Rung(planLadder(640, 360)).name, '360p');
    assert.equal(pickMp4Rung(planLadder(160, 90)).name, '90p');
  });
});

describe('planFrameRate', () => {
  it('keeps ≤30 fps, halves 50/60 and caps other high rates', () => {
    assert.equal(planFrameRate(30).value, 30);
    assert.equal(planFrameRate(24).value, 24);
    assert.equal(planFrameRate(60).value, 30);
    assert.equal(planFrameRate(50).value, 25);
    assert.equal(planFrameRate(120).value, 30);
    assert.equal(planFrameRate(35).value, 30);
    assert.equal(planFrameRate(null).value, 30);
  });

  it('keeps NTSC rates as exact rationals', () => {
    assert.equal(planFrameRate(29.97).expr, '30000/1001');
    assert.equal(planFrameRate(59.94).expr, '30000/1001');
    assert.equal(planFrameRate(23.976).expr, '24000/1001');
  });
});

describe('resolveClipRange', () => {
  it('returns the whole source without a trim', () => {
    assert.deepEqual(resolveClipRange(10), { startSec: 0, durationSec: 10, trimmed: false });
    assert.deepEqual(resolveClipRange(10, { trimStartMs: null, trimEndMs: null }), {
      startSec: 0,
      durationSec: 10,
      trimmed: false,
    });
  });

  it('applies and clamps a trim on the source timeline', () => {
    assert.deepEqual(resolveClipRange(10, { trimStartMs: 2000, trimEndMs: 5000 }), {
      startSec: 2,
      durationSec: 3,
      trimmed: true,
    });
    assert.deepEqual(resolveClipRange(10, { trimStartMs: -500, trimEndMs: 4000 }), {
      startSec: 0,
      durationSec: 4,
      trimmed: true,
    });
    assert.deepEqual(resolveClipRange(10, { trimStartMs: 8000, trimEndMs: 99_000 }), {
      startSec: 8,
      durationSec: 2,
      trimmed: true,
    });
    assert.deepEqual(resolveClipRange(10, { trimStartMs: 5000 }), {
      startSec: 5,
      durationSec: 5,
      trimmed: true,
    });
    assert.deepEqual(resolveClipRange(10, { trimEndMs: 3000 }), {
      startSec: 0,
      durationSec: 3,
      trimmed: true,
    });
  });

  it('treats a trim that keeps ≥99.5 % as no trim', () => {
    assert.equal(resolveClipRange(10, { trimStartMs: 0, trimEndMs: 10_000 }).trimmed, false);
    assert.equal(resolveClipRange(10, { trimStartMs: 20, trimEndMs: 10_500 }).trimmed, false);
  });

  it('rejects empty, inverted, too short and non-finite ranges', () => {
    assert.equal(
      reason(() => resolveClipRange(10, { trimStartMs: 5000, trimEndMs: 5000 })),
      FailureReason.INVALID_TRIM,
    );
    assert.equal(
      reason(() => resolveClipRange(10, { trimStartMs: 6000, trimEndMs: 2000 })),
      FailureReason.INVALID_TRIM,
    );
    assert.equal(
      reason(() => resolveClipRange(10, { trimStartMs: 1000, trimEndMs: 1300 })),
      FailureReason.INVALID_TRIM,
    );
    assert.equal(
      reason(() => resolveClipRange(10, { trimStartMs: 12_000, trimEndMs: 15_000 })),
      FailureReason.INVALID_TRIM,
    );
    assert.equal(
      reason(() => resolveClipRange(10, { trimStartMs: Number.NaN })),
      FailureReason.INVALID_TRIM,
    );
    assert.equal(
      reason(() => resolveClipRange(10, { trimEndMs: Number.POSITIVE_INFINITY })),
      FailureReason.INVALID_TRIM,
    );
  });
});

describe('resolveCoverOffset', () => {
  const clip = { startSec: 2, durationSec: 10, trimmed: true };

  it('defaults to 10 % into the clip', () => {
    assert.equal(resolveCoverOffset(clip), 1);
    assert.equal(resolveCoverOffset(clip, null), 1);
  });

  it('maps source time to a clip offset and clamps into the clip', () => {
    assert.equal(resolveCoverOffset(clip, 5000), 3);
    assert.equal(resolveCoverOffset(clip, 500), 0);
    assert.ok(resolveCoverOffset(clip, 99_000) <= 9.9 + 1e-9);
    assert.equal(resolveCoverOffset(clip, Number.NaN), 1);
  });
});
