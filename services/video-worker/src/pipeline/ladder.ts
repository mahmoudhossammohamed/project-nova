export interface Rung {
  /** Rendition name used in storage keys and playlists, e.g. `720p`. */
  name: string;
  width: number;
  height: number;
  crf: number;
  maxrateKbps: number;
  bufsizeKbps: number;
  audioKbps: number;
}

interface Profile {
  short: number;
  crf: number;
  maxrateKbps: number;
  audioKbps: number;
}

/** Standard ladder rungs by short side. Bitrates are sized for 16:9 social video at ≤30 fps. */
export const STANDARD_PROFILES: readonly Profile[] = [
  { short: 360, crf: 26, maxrateKbps: 900, audioKbps: 96 },
  { short: 720, crf: 24, maxrateKbps: 2800, audioKbps: 128 },
  { short: 1080, crf: 23, maxrateKbps: 5500, audioKbps: 128 },
];

export const MAX_SHORT_SIDE = 1080;
/** A source whose short side exceeds the best standard rung by more than this gets an extra native rung. */
const NATIVE_RUNG_THRESHOLD = 1.15;
const MIN_MAXRATE_KBPS = 120;

const evenFloor = (n: number): number => Math.max(2, Math.floor(n / 2) * 2);
const evenRound = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

function profileFor(shortSide: number): Profile {
  return (
    STANDARD_PROFILES.find((p) => shortSide <= p.short) ??
    STANDARD_PROFILES[STANDARD_PROFILES.length - 1]
  );
}

function buildRung(
  shortTarget: number,
  srcShort: number,
  srcLong: number,
  portrait: boolean,
): Rung {
  const profile = profileFor(shortTarget);
  const short = evenFloor(Math.min(shortTarget, srcShort));
  const long =
    srcShort === short
      ? evenFloor(srcLong)
      : Math.min(evenRound((srcLong * short) / srcShort), evenFloor(srcLong));

  // Scale the profile's bitrate by pixel count so odd/small rungs do not get oversized budgets.
  const refPixels = profile.short * profile.short * (16 / 9);
  const ratio = Math.min((short * long) / refPixels, 1);
  const maxrateKbps = Math.max(
    MIN_MAXRATE_KBPS,
    Math.round((profile.maxrateKbps * ratio) / 10) * 10,
  );

  return {
    name: `${short}p`,
    width: portrait ? short : long,
    height: portrait ? long : short,
    crf: profile.crf,
    maxrateKbps,
    bufsizeKbps: maxrateKbps * 2,
    audioKbps: profile.audioKbps,
  };
}

/**
 * Plans the rendition ladder from the DISPLAY dimensions (rotation/SAR already applied).
 *
 *  - Rungs are keyed on the short side so portrait and landscape get the same quality tiers.
 *  - Never upscales: rungs larger than the source short side are dropped.
 *  - A source between standard rungs (e.g. 540p) gets one extra native-resolution rung.
 *  - Always returns at least one rung (tiny sources get a single `<short>p` rung).
 *  - Ascending order; all dimensions are even.
 */
export function planLadder(displayWidth: number, displayHeight: number): Rung[] {
  const portrait = displayHeight > displayWidth;
  const srcShort = Math.min(displayWidth, displayHeight);
  const srcLong = Math.max(displayWidth, displayHeight);

  const targets: number[] = STANDARD_PROFILES.map((p) => p.short).filter(
    (s) => s <= srcShort && s <= MAX_SHORT_SIDE,
  );
  const best = targets[targets.length - 1];
  if (best === undefined) {
    targets.push(srcShort);
  } else if (srcShort <= MAX_SHORT_SIDE && srcShort > best * NATIVE_RUNG_THRESHOLD) {
    targets.push(srcShort);
  }

  const rungs: Rung[] = [];
  for (const target of targets) {
    const rung = buildRung(target, srcShort, srcLong, portrait);
    if (!rungs.some((r) => r.name === rung.name)) rungs.push(rung);
  }
  return rungs;
}

/** Largest rung with a short side ≤ 720 (progressive MP4 fallback); falls back to the smallest rung. */
export function pickMp4Rung(rungs: Rung[]): Rung {
  const eligible = rungs.filter((r) => Math.min(r.width, r.height) <= 720);
  return eligible.length > 0 ? eligible[eligible.length - 1] : rungs[0];
}

/** Output frame rate: keep ≤30 fps, halve very high rates (50/60 → 25/30), cap everything else at 30. */
export function planFrameRate(sourceFps: number | null): { value: number; expr: string } {
  let fps = sourceFps ?? 30;
  if (fps > 45) fps /= 2;
  if (fps > 30.05) fps = 30;
  if (fps < 1) fps = 1;
  const known: Array<[number, string]> = [
    [23.976, '24000/1001'],
    [29.97, '30000/1001'],
  ];
  for (const [value, expr] of known) {
    if (Math.abs(fps - value) < 0.02) return { value, expr };
  }
  const rounded = Math.round(fps * 1000) / 1000;
  return { value: rounded, expr: String(rounded) };
}

/** Keyframe interval: one every 2 s, so a 4 s HLS segment always contains whole GOPs. */
export const GOP_SECONDS = 2;
export const HLS_SEGMENT_SECONDS = 4;
export const gopFrames = (fps: number): number => Math.max(1, Math.round(fps * GOP_SECONDS));
