/** Canonical object-storage key builders. Keys never start with "/" and never contain "..". */
const safeExt = (ext: string): string => {
  const cleaned = ext.replace(/^\./, '').toLowerCase();
  if (!/^[a-z0-9]{1,8}$/.test(cleaned)) throw new Error(`Invalid file extension: ${ext}`);
  return cleaned;
};

export const storageKeys = {
  videoSource: (videoId: string, ext: string) => `videos/${videoId}/source.${safeExt(ext)}`,
  videoPrefix: (videoId: string) => `videos/${videoId}/`,
  videoHlsMaster: (videoId: string) => `videos/${videoId}/hls/master.m3u8`,
  videoHlsPlaylist: (videoId: string, rendition: string) =>
    `videos/${videoId}/hls/${rendition}/index.m3u8`,
  videoMp4: (videoId: string, rendition: string) => `videos/${videoId}/mp4/${rendition}.mp4`,
  videoThumbnail: (videoId: string) => `videos/${videoId}/thumb.jpg`,
  videoCover: (videoId: string, ext: string) => `videos/${videoId}/cover.${safeExt(ext)}`,
  avatar: (userId: string, uuid: string, ext: string) =>
    `avatars/${userId}/${uuid}.${safeExt(ext)}`,
  profileCover: (userId: string, uuid: string, ext: string) =>
    `covers/${userId}/${uuid}.${safeExt(ext)}`,
  projectImage: (ownerId: string, uuid: string, ext: string) =>
    `projects/${ownerId}/${uuid}.${safeExt(ext)}`,
  storyMedia: (authorId: string, uuid: string, ext: string) =>
    `stories/${authorId}/${uuid}.${safeExt(ext)}`,
  chatMedia: (ownerId: string, uuid: string, ext: string) =>
    `chat/${ownerId}/${uuid}.${safeExt(ext)}`,
  verificationDoc: (userId: string, uuid: string, ext: string) =>
    `verification/${userId}/${uuid}.${safeExt(ext)}`,
} as const;

/** Prefixes whose objects must never be served publicly (signed/authorised access only). */
export const PRIVATE_PREFIXES = ['chat/', 'verification/'] as const;

export function isPrivateKey(key: string): boolean {
  return PRIVATE_PREFIXES.some((p) => key.startsWith(p));
}

export function assertSafeKey(key: string): void {
  if (
    !key ||
    key.startsWith('/') ||
    key.includes('..') ||
    key.includes('\\') ||
    key.includes('\0')
  ) {
    throw new Error('Unsafe storage key');
  }
}
