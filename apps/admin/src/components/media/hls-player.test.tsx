import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { HlsPlayer } from './hls-player';

type Handler = (event: string, data: { fatal: boolean }) => void;

const hls = vi.hoisted(() => {
  const state = {
    supported: true,
    instances: [] as Array<{
      source?: string;
      destroyed: boolean;
      handlers: Record<string, Handler>;
    }>,
  };
  class FakeHls {
    static Events = { ERROR: 'hlsError' };
    static isSupported = () => state.supported;
    private record = {
      source: undefined as string | undefined,
      destroyed: false,
      handlers: {} as Record<string, Handler>,
    };
    constructor() {
      state.instances.push(this.record);
    }
    on(event: string, handler: Handler) {
      this.record.handlers[event] = handler;
    }
    loadSource(url: string) {
      this.record.source = url;
    }
    attachMedia() {}
    destroy() {
      this.record.destroyed = true;
    }
  }
  return { state, FakeHls };
});
vi.mock('hls.js', () => ({ default: hls.FakeHls }));

const video = () => screen.getByLabelText('Video preview') as HTMLVideoElement;

beforeEach(() => {
  hls.state.supported = true;
  hls.state.instances.length = 0;
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('');
});
afterEach(() => vi.restoreAllMocks());

describe('HlsPlayer', () => {
  it('shows an explanatory placeholder without any rendition', () => {
    renderWithProviders(<HlsPlayer />);
    expect(
      screen.getByText('No playable rendition is available for this video.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Video preview')).not.toBeInTheDocument();
  });

  it('uses hls.js with the signed manifest URL and destroys it on unmount', async () => {
    const { unmount } = renderWithProviders(
      <HlsPlayer hlsUrl="https://cdn.test/v/master.m3u8?sig=1" mp4Url="https://cdn.test/v.mp4" />,
    );
    await waitFor(() => expect(hls.state.instances).toHaveLength(1));
    expect(hls.state.instances[0]!.source).toBe('https://cdn.test/v/master.m3u8?sig=1');
    unmount();
    expect(hls.state.instances[0]!.destroyed).toBe(true);
  });

  it('uses native HLS when the browser supports it', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe');
    renderWithProviders(<HlsPlayer hlsUrl="https://cdn.test/v/master.m3u8" />);
    expect(video().src).toBe('https://cdn.test/v/master.m3u8');
    expect(hls.state.instances).toHaveLength(0);
  });

  it('falls back to the MP4 rendition on a fatal HLS error', async () => {
    renderWithProviders(
      <HlsPlayer hlsUrl="https://cdn.test/m.m3u8" mp4Url="https://cdn.test/v.mp4" />,
    );
    await waitFor(() => expect(hls.state.instances).toHaveLength(1));
    act(() => hls.state.instances[0]!.handlers['hlsError']!('hlsError', { fatal: true }));
    expect(hls.state.instances[0]!.destroyed).toBe(true);
    expect(video().src).toBe('https://cdn.test/v.mp4');
  });

  it('falls back to MP4 when Media Source Extensions are unavailable', async () => {
    hls.state.supported = false;
    renderWithProviders(
      <HlsPlayer hlsUrl="https://cdn.test/m.m3u8" mp4Url="https://cdn.test/v.mp4" />,
    );
    await waitFor(() => expect(video().src).toBe('https://cdn.test/v.mp4'));
    expect(hls.state.instances).toHaveLength(0);
  });

  it('reports a playback error when no fallback exists, and clears it once media loads', async () => {
    renderWithProviders(<HlsPlayer mp4Url="https://cdn.test/expired.mp4" />);
    fireEvent.error(video());
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.loadedMetadata(video());
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});
