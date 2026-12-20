'use client';

import { useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n/client';
import { cn } from '@/lib/cn';

export interface HlsPlayerProps {
  /** Signed HLS manifest URL (preferred). */
  hlsUrl?: string | null;
  /** Signed progressive MP4 URL (fallback). */
  mp4Url?: string | null;
  poster?: string | null;
  className?: string;
  label?: string;
}

type Status = 'loading' | 'ready' | 'error';

/**
 * Video preview. Uses hls.js where Media Source Extensions exist, the browser's native HLS (Safari)
 * otherwise, and falls back to the progressive MP4 rendition when HLS is missing or fails fatally.
 */
export function HlsPlayer({ hlsUrl, mp4Url, poster, className, label }: HlsPlayerProps) {
  const t = useT();
  const ref = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<Status>('loading');

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let disposed = false;
    let hls: { destroy(): void } | undefined;

    const fallbackToMp4 = () => {
      if (disposed) return;
      if (mp4Url) {
        video.src = mp4Url;
        video.load();
      } else {
        setStatus('error');
      }
    };

    setStatus('loading');
    if (!hlsUrl) {
      fallbackToMp4();
      return () => {
        disposed = true;
        video.removeAttribute('src');
        video.load();
      };
    }

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = hlsUrl;
    } else {
      import('hls.js')
        .then(({ default: Hls }) => {
          if (disposed) return;
          if (!Hls.isSupported()) return fallbackToMp4();
          const instance = new Hls({ enableWorker: true, lowLatencyMode: false });
          hls = instance;
          instance.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal) {
              instance.destroy();
              hls = undefined;
              fallbackToMp4();
            }
          });
          instance.loadSource(hlsUrl);
          instance.attachMedia(video);
        })
        .catch(fallbackToMp4);
    }

    return () => {
      disposed = true;
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [hlsUrl, mp4Url]);

  if (!hlsUrl && !mp4Url) {
    return (
      <div
        className={cn(
          'flex aspect-video items-center justify-center rounded-lg bg-subtle p-6 text-center text-sm text-muted',
          className,
        )}
      >
        {t('videos.detail.previewUnavailable')}
      </div>
    );
  }

  return (
    <div className={cn('relative overflow-hidden rounded-lg bg-black', className)}>
      <video
        ref={ref}
        controls
        playsInline
        preload="metadata"
        poster={poster ?? undefined}
        aria-label={label ?? t('videos.detail.previewLabel')}
        onLoadedMetadata={() => setStatus('ready')}
        onCanPlay={() => setStatus('ready')}
        onError={() => {
          // A source error before metadata arrived (expired signature, 404).
          setStatus((s) => (s === 'ready' ? s : 'error'));
        }}
        className="max-h-[70vh] w-full"
      />
      {status === 'error' ? (
        <p
          role="alert"
          className="absolute inset-x-0 bottom-0 bg-black/80 p-3 text-center text-sm text-white"
        >
          {t('videos.detail.previewError')}
        </p>
      ) : null}
    </div>
  );
}
