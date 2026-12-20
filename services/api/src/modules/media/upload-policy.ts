import { storageKeys } from '@nova/shared-contracts';
import { MediaPurpose } from '../../generated/prisma/client';

/** Container/format families recognised by the magic-byte sniffer. */
export type MediaFamily = 'jpeg' | 'png' | 'webp' | 'gif' | 'pdf' | 'iso-bmff' | 'matroska';

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska'] as const;

/** MIME type → format family the file content must have (declared type and bytes must agree). */
const FAMILY_OF_MIME: Record<string, MediaFamily> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
  'video/mp4': 'iso-bmff',
  'video/quicktime': 'iso-bmff',
  'video/3gpp': 'iso-bmff',
  'video/webm': 'matroska',
  'video/x-matroska': 'matroska',
};

const EXTENSION_OF_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/3gpp': '3gp',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
};

export type SizeClass = 'image' | 'video';

interface PurposePolicy {
  mimeTypes: readonly string[];
  /** Which configured limit applies (`UPLOAD_MAX_IMAGE_MB` or the `upload.maxVideoMb` setting). */
  sizeClass: SizeClass;
  /** Stricter limit for the purpose in MB (applied on top of the class limit). */
  maxMb?: number;
  buildKey: (ownerId: string, uuid: string, ext: string) => string;
}

/** Per purpose: allowed MIME types, size class and storage key layout (`storageKeys`). */
export const UPLOAD_POLICIES: Record<MediaPurpose, PurposePolicy> = {
  [MediaPurpose.VIDEO_SOURCE]: {
    mimeTypes: [...VIDEO_TYPES, 'video/3gpp'],
    sizeClass: 'video',
    // the key is derived from the video id (see VideosService), not from this builder
    buildKey: (ownerId, uuid, ext) => storageKeys.videoSource(uuid, ext),
  },
  [MediaPurpose.VIDEO_COVER]: {
    mimeTypes: IMAGE_TYPES,
    sizeClass: 'image',
    buildKey: (ownerId, uuid, ext) => storageKeys.profileCover(ownerId, `video-${uuid}`, ext),
  },
  [MediaPurpose.AVATAR]: {
    mimeTypes: IMAGE_TYPES,
    sizeClass: 'image',
    buildKey: storageKeys.avatar,
  },
  [MediaPurpose.PROFILE_COVER]: {
    mimeTypes: IMAGE_TYPES,
    sizeClass: 'image',
    buildKey: storageKeys.profileCover,
  },
  [MediaPurpose.PROJECT_IMAGE]: {
    mimeTypes: IMAGE_TYPES,
    sizeClass: 'image',
    buildKey: storageKeys.projectImage,
  },
  [MediaPurpose.STORY_MEDIA]: {
    mimeTypes: [...IMAGE_TYPES, ...VIDEO_TYPES],
    sizeClass: 'video',
    buildKey: storageKeys.storyMedia,
  },
  [MediaPurpose.CHAT_IMAGE]: {
    mimeTypes: [...IMAGE_TYPES, 'image/gif'],
    sizeClass: 'image',
    buildKey: storageKeys.chatMedia,
  },
  [MediaPurpose.CHAT_VIDEO]: {
    mimeTypes: VIDEO_TYPES,
    sizeClass: 'video',
    buildKey: storageKeys.chatMedia,
  },
  [MediaPurpose.VERIFICATION_DOCUMENT]: {
    mimeTypes: [...IMAGE_TYPES, 'application/pdf'],
    sizeClass: 'image',
    buildKey: storageKeys.verificationDoc,
  },
};

export function isAllowedMime(purpose: MediaPurpose, mimeType: string): boolean {
  return UPLOAD_POLICIES[purpose].mimeTypes.includes(mimeType);
}

export function allowedMimeTypes(purpose: MediaPurpose): readonly string[] {
  return UPLOAD_POLICIES[purpose].mimeTypes;
}

export function extensionForMime(mimeType: string): string {
  const ext = EXTENSION_OF_MIME[mimeType];
  if (!ext) throw new Error(`No extension for ${mimeType}`);
  return ext;
}

export function buildUploadKey(
  purpose: MediaPurpose,
  ownerId: string,
  uuid: string,
  mimeType: string,
): string {
  return UPLOAD_POLICIES[purpose].buildKey(ownerId, uuid, extensionForMime(mimeType));
}

export function maxBytesForPurpose(
  purpose: MediaPurpose,
  limits: { maxImageMb: number; maxVideoMb: number },
): number {
  const policy = UPLOAD_POLICIES[purpose];
  const classMb = policy.sizeClass === 'image' ? limits.maxImageMb : limits.maxVideoMb;
  return Math.floor(Math.min(classMb, policy.maxMb ?? classMb) * 1024 * 1024);
}

/** Bytes the sniffer needs (`readRange(key, 0, SNIFF_BYTES - 1)`). */
export const SNIFF_BYTES = 64;

/** Detects the format family from the leading bytes of a file; `null` when unrecognised. */
export function sniffFamily(head: Buffer): MediaFamily | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (
    head.length >= 8 &&
    head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'png';
  }
  if (head.length >= 12 && head.toString('latin1', 0, 4) === 'RIFF') {
    return head.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null;
  }
  if (head.length >= 6 && ['GIF87a', 'GIF89a'].includes(head.toString('latin1', 0, 6))) {
    return 'gif';
  }
  if (head.length >= 5 && head.toString('latin1', 0, 5) === '%PDF-') return 'pdf';
  if (head.length >= 12 && head.toString('latin1', 4, 8) === 'ftyp') return 'iso-bmff';
  if (head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3) return 'matroska';
  return null;
}

/** `true` when the bytes really are the format the declared MIME type promises. */
export function contentMatchesMime(head: Buffer, mimeType: string): boolean {
  const expected = FAMILY_OF_MIME[mimeType];
  return expected !== undefined && sniffFamily(head) === expected;
}
