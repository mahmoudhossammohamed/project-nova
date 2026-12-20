import { MediaPurpose } from '../../generated/prisma/client';
import { resolveRange } from './http-range';
import { contentMatchesMime, isAllowedMime, sniffFamily } from './upload-policy';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(8)]);

describe('upload policy', () => {
  it('allows image types for avatars and rejects video/pdf', () => {
    expect(isAllowedMime(MediaPurpose.AVATAR, 'image/png')).toBe(true);
    expect(isAllowedMime(MediaPurpose.AVATAR, 'video/mp4')).toBe(false);
    expect(isAllowedMime(MediaPurpose.AVATAR, 'application/pdf')).toBe(false);
  });

  it('sniffs magic bytes and compares them with the declared type', () => {
    expect(sniffFamily(PNG)).toBe('png');
    expect(sniffFamily(JPEG)).toBe('jpeg');
    expect(sniffFamily(MP4)).toBe('iso-bmff');
    expect(sniffFamily(Buffer.from('hello world, not media'))).toBeNull();
    expect(contentMatchesMime(PNG, 'image/png')).toBe(true);
    expect(contentMatchesMime(PNG, 'image/jpeg')).toBe(false);
    expect(contentMatchesMime(MP4, 'video/mp4')).toBe(true);
  });
});

describe('resolveRange', () => {
  it('handles open, closed and suffix ranges', () => {
    expect(resolveRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(resolveRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(resolveRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(resolveRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 });
  });

  it('flags unsatisfiable ranges and ignores malformed ones', () => {
    expect(resolveRange('bytes=100-', 100)).toBe('unsatisfiable');
    expect(resolveRange('bytes=-0', 100)).toBe('unsatisfiable');
    expect(resolveRange('items=0-1', 100)).toBeNull();
    expect(resolveRange('bytes=9-1', 100)).toBeNull();
    expect(resolveRange(undefined, 100)).toBeNull();
  });
});
