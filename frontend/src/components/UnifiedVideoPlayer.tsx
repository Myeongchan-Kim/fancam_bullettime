import React, { useEffect, useRef } from 'react';
import YouTube, { YouTubeEvent, YouTubePlayer, YouTubeProps } from 'react-youtube';

const DIRECT_MEDIA_REGEX = /\.(?:mp4|webm|m4v|mov)(?:\?.*)?$/i;

export function isDirectMediaUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const cleaned = url.trim();
  if (!cleaned.startsWith('http://') && !cleaned.startsWith('https://')) return false;
  try {
    const parsed = new URL(cleaned);
    return DIRECT_MEDIA_REGEX.test(parsed.pathname);
  } catch {
    return DIRECT_MEDIA_REGEX.test(cleaned);
  }
}

export function createHtml5PlayerAdapter(videoEl: HTMLVideoElement): YouTubePlayer {
  return {
    playVideo: () => {
      try {
        const p = videoEl.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // Ignore autoplay policy errors
      }
    },
    pauseVideo: () => {
      try {
        videoEl.pause();
      } catch {
        // Ignore
      }
    },
    seekTo: (seconds: number, _allowSeekAhead?: boolean) => {
      try {
        if (Number.isFinite(seconds)) {
          videoEl.currentTime = Math.max(0, seconds);
        }
      } catch {
        // Ignore
      }
    },
    getCurrentTime: () => {
      try {
        return Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
      } catch {
        return 0;
      }
    },
    getDuration: () => {
      try {
        return Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
      } catch {
        return 0;
      }
    },
    getPlayerState: () => {
      if (videoEl.ended) return 0;
      if (videoEl.paused) return 2;
      return 1;
    },
    mute: () => {
      videoEl.muted = true;
    },
    unMute: () => {
      videoEl.muted = false;
    },
    isMuted: () => Boolean(videoEl.muted),
    setVolume: (vol: number) => {
      videoEl.volume = Math.max(0, Math.min(1, vol / 100));
    },
    getIframe: () => videoEl as unknown as HTMLIFrameElement,
  } as unknown as YouTubePlayer;
}

export interface UnifiedVideoPlayerProps {
  videoId: string;
  videoUrl?: string | null;
  opts?: YouTubeProps['opts'];
  rotation?: 0 | 90 | 180 | 270;
  cropVertical?: boolean;
  onReady?: (e: YouTubeEvent) => void;
  onPlay?: (e: YouTubeEvent) => void;
  onPause?: (e: YouTubeEvent) => void;
  onStateChange?: (e: YouTubeEvent<number>) => void;
  className?: string;
  iframeClassName?: string;
}

const UnifiedVideoPlayer: React.FC<UnifiedVideoPlayerProps> = ({
  videoId,
  videoUrl,
  opts,
  rotation = 0,
  cropVertical = false,
  onReady,
  onPlay,
  onPause,
  onStateChange,
  className,
  iframeClassName,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const adapterRef = useRef<YouTubePlayer | null>(null);
  const readyFiredRef = useRef(false);

  const isDirect = isDirectMediaUrl(videoUrl);
  const initialMute = opts?.playerVars?.mute === 1;
  const initialStart = typeof opts?.playerVars?.start === 'number' ? opts.playerVars.start : 0;
  const showControls = opts?.playerVars?.controls === 1;

  useEffect(() => {
    if (!isDirect) return;
    readyFiredRef.current = false;
    const el = videoRef.current;
    if (!el) return;

    el.muted = Boolean(initialMute);
    const adapter = createHtml5PlayerAdapter(el);
    adapterRef.current = adapter;

    const fireReady = () => {
      if (readyFiredRef.current) return;
      readyFiredRef.current = true;
      if (initialStart > 0) {
        try {
          el.currentTime = initialStart;
        } catch {
          // Ignore seek before metadata
        }
      }
      if (onReady) {
        onReady({ target: adapter, data: null } as unknown as YouTubeEvent);
      }
    };

    if (el.readyState >= 1) {
      fireReady();
    } else {
      el.addEventListener('loadedmetadata', fireReady, { once: true });
    }
    return () => {
      el.removeEventListener('loadedmetadata', fireReady);
    };
  }, [isDirect, videoUrl, initialMute, initialStart, onReady]);

  const isQuarterTurn = rotation === 90 || rotation === 270;
  const transformParts: string[] = [];
  if (cropVertical) {
    transformParts.push('translateX(-50%)');
  }
  if (rotation) {
    transformParts.push(isQuarterTurn ? `rotate(${rotation}deg) scale(1.78)` : `rotate(${rotation}deg)`);
  }
  const mediaWrapperStyle: React.CSSProperties | undefined =
    cropVertical || rotation
      ? {
          ...(cropVertical
            ? {
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: '50%',
                width: '316.05%',
                height: '100%',
              }
            : {}),
          ...(transformParts.length > 0
            ? {
                transform: transformParts.join(' '),
                transformOrigin: 'center center',
              }
            : {}),
        }
      : undefined;

  const mergedOpts: YouTubeProps['opts'] = opts
    ? {
        ...opts,
        playerVars: {
          cc_load_policy: 0,
          ...opts.playerVars,
        },
      }
    : { playerVars: { cc_load_policy: 0 } };

  if (!isDirect) {
    if (rotation || cropVertical) {
      return (
        <div className={`${className || ''} overflow-hidden`}>
          <div className="w-full h-full" style={mediaWrapperStyle}>
            <YouTube
              videoId={videoId}
              opts={mergedOpts}
              onReady={onReady}
              onPlay={onPlay}
              onPause={onPause}
              onStateChange={onStateChange}
              className="w-full h-full"
              iframeClassName={iframeClassName}
            />
          </div>
        </div>
      );
    }
    return (
      <YouTube
        videoId={videoId}
        opts={mergedOpts}
        onReady={onReady}
        onPlay={onPlay}
        onPause={onPause}
        onStateChange={onStateChange}
        className={className}
        iframeClassName={iframeClassName}
      />
    );
  }

  return (
    <div className={`${className || ''} overflow-hidden`}>
      <video
        ref={videoRef}
        src={videoUrl || undefined}
        style={mediaWrapperStyle}
        className={`${iframeClassName || 'w-full h-full block'} object-contain bg-black`}
        playsInline
        preload="auto"
        muted={Boolean(initialMute)}
        controls={Boolean(showControls)}
        // @ts-expect-error referrerPolicy is supported by browsers on HTMLVideoElement to avoid hotlink blocks
        referrerPolicy="no-referrer"
        onPlay={() => {
          const target = adapterRef.current || (videoRef.current ? createHtml5PlayerAdapter(videoRef.current) : null);
          if (!target) return;
          onPlay?.({ target, data: 1 } as unknown as YouTubeEvent);
          onStateChange?.({ target, data: 1 } as unknown as YouTubeEvent<number>);
        }}
        onPause={() => {
          const target = adapterRef.current || (videoRef.current ? createHtml5PlayerAdapter(videoRef.current) : null);
          if (!target) return;
          onPause?.({ target, data: 2 } as unknown as YouTubeEvent);
          onStateChange?.({ target, data: 2 } as unknown as YouTubeEvent<number>);
        }}
        onEnded={() => {
          const target = adapterRef.current || (videoRef.current ? createHtml5PlayerAdapter(videoRef.current) : null);
          if (!target) return;
          onStateChange?.({ target, data: 0 } as unknown as YouTubeEvent<number>);
        }}
      />
    </div>
  );
};

export default UnifiedVideoPlayer;
