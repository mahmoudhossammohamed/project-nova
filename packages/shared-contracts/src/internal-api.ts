/** Worker → API callback contract (authenticated with the `X-Internal-Token` header). */
export const INTERNAL_TOKEN_HEADER = 'x-internal-token';

export interface VideoRendition {
  name: string; // e.g. "360p"
  width: number;
  height: number;
  bitrateKbps: number;
  playlistKey: string; // videos/<id>/hls/<name>/index.m3u8
  mp4Key?: string; // videos/<id>/mp4/<name>.mp4
  sizeBytes: number;
}

export interface VideoProcessingProgress {
  progress: number; // 0..100
  stage: 'download' | 'probe' | 'thumbnail' | 'transcode' | 'package' | 'upload';
}

export interface VideoProcessingResult {
  status: 'READY' | 'FAILED';
  error?: string;
  durationMs?: number;
  width?: number;
  height?: number;
  sizeBytes?: number; // total size of all produced outputs
  mimeType?: string; // of the source
  hlsMasterKey?: string;
  mp4Key?: string;
  thumbnailKey?: string;
  renditions?: VideoRendition[];
}

export interface StoryProcessingResult {
  status: 'READY' | 'FAILED';
  error?: string;
  mediaKey?: string;
  thumbnailKey?: string;
  durationMs?: number;
}
