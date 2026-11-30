import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import UnifiedVideoPlayer, { isDirectMediaUrl, createHtml5PlayerAdapter } from './UnifiedVideoPlayer';

describe('UnifiedVideoPlayer direct MP4 & YouTube adapter', () => {
  it('detects direct MP4/WebM URLs vs YouTube URLs', () => {
    expect(isDirectMediaUrl('https://www.kgirls.net/files/attach/images/foo.mp4')).toBe(true);
    expect(isDirectMediaUrl('https://cdn.example.com/clip.webm?token=123')).toBe(true);
    expect(isDirectMediaUrl('https://www.youtube.com/watch?v=0qGNqMTzayc')).toBe(false);
    expect(isDirectMediaUrl(undefined)).toBe(false);
  });

  it('renders HTML5 <video> with referrerPolicy="no-referrer" for direct MP4 URLs', () => {
    const html = renderToStaticMarkup(
      <UnifiedVideoPlayer
        videoId="mp4_123456789abc"
        videoUrl="https://www.kgirls.net/files/attach/images/test.mp4"
        className="w-full h-full"
        iframeClassName="w-full h-full block"
      />
    );
    expect(html).toContain('<video');
    expect(html).toContain('src="https://www.kgirls.net/files/attach/images/test.mp4"');
    expect(html).toContain('referrerPolicy="no-referrer"');
  });

  it('exposes YouTube-compatible Player API methods on HTML5 video adapter', () => {
    let playCalled = false;
    let pauseCalled = false;
    const mockVideoEl: any = {
      currentTime: 5.5,
      duration: 28.5,
      paused: true,
      ended: false,
      muted: true,
      volume: 1,
      play: () => {
        playCalled = true;
        mockVideoEl.paused = false;
        return Promise.resolve();
      },
      pause: () => {
        pauseCalled = true;
        mockVideoEl.paused = true;
      },
    };

    const adapter = createHtml5PlayerAdapter(mockVideoEl);
    expect(adapter.getCurrentTime()).toBe(5.5);
    expect(adapter.getDuration()).toBe(28.5);
    expect(adapter.getPlayerState()).toBe(2); // paused
    expect(adapter.isMuted()).toBe(true);
    expect(adapter.getIframe()).toBe(mockVideoEl);

    adapter.seekTo(12.25, true);
    expect(mockVideoEl.currentTime).toBe(12.25);

    adapter.unMute();
    expect(mockVideoEl.muted).toBe(false);

    adapter.playVideo();
    expect(playCalled).toBe(true);
    expect(adapter.getPlayerState()).toBe(1); // playing

    adapter.pauseVideo();
    expect(pauseCalled).toBe(true);
    expect(adapter.getPlayerState()).toBe(2); // paused

    adapter.mute();
    expect(mockVideoEl.muted).toBe(true);
  });

  it('applies exact-fit zero-crop CSS rotation transform when rotation prop is 90 or 270', () => {
    const html = renderToStaticMarkup(
      <UnifiedVideoPlayer
        videoId="8DpVi4Xw1l0"
        videoUrl="https://www.youtube.com/watch?v=8DpVi4Xw1l0"
        rotation={90}
        className="w-full h-full"
      />
    );
    expect(html).toContain('rotate(90deg)');
    expect(html).toContain('177.78%');
    expect(html).toContain('56.25%');
  });

  it('applies 9:16 pillarbox crop styling when cropVertical is enabled', () => {
    const html = renderToStaticMarkup(
      <UnifiedVideoPlayer
        videoId="6xbVjMlhO-U"
        videoUrl="https://www.youtube.com/watch?v=6xbVjMlhO-U"
        cropVertical
        className="w-full h-full"
      />
    );
    expect(html).toContain('316.05%');
  });
});
