import { useState, useEffect, useRef, useMemo, useImperativeHandle, forwardRef, useCallback } from 'react';
import { YouTubeEvent, YouTubePlayer } from 'react-youtube';
import { Maximize2, ExternalLink, Volume2, VolumeX, Sparkles, Play, Monitor, RotateCw, Crop } from 'lucide-react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { Video } from '../types';
import { getMasterConcertTime, getLocalVideoTime, isVideoActiveAtConcertTime, evaluateSlaveSyncAction } from '../utils/timelineSync';
import { packMobileTiles, packMobileLiveAndStandbyTiles, packDesktopExtraRows, isVerticalVideo, getMobileLiveSlaveIds, getAdaptiveMobileSlaveCap, VideoTile } from '../utils/tilePacker';
import { useGlobalAudio } from '../context/AudioContext';
import { SlaveVideoTile } from './multi-angle/SlaveVideoTile';
import UnifiedVideoPlayer from './UnifiedVideoPlayer';

export interface MultiAnglePlayerRef {
  getCurrentConcertTime: () => number;
}

interface MultiAnglePlayerProps {
  videos: Video[];
  isLoadingData?: boolean;
}

const MultiAnglePlayer = forwardRef<MultiAnglePlayerRef, MultiAnglePlayerProps>(({ videos, isLoadingData = false }, ref) => {
  const navigate = useNavigate();
  const location = useLocation();
  const queryParams = new URLSearchParams(location.search);
  const initialTime = parseInt(queryParams.get('t') || '0', 10);
  const { isMuted, toggleGlobalMute, setActiveAudioSource } = useGlobalAudio();

  const [masterId, setMasterId] = useState<number | undefined>(() => {
    const firstActive = videos.find(v => !v.is_unavailable);
    return firstActive ? firstActive.id : videos[0]?.id;
  });
  const [players, setPlayers] = useState<{ [key: number]: YouTubePlayer }>({});
  const playersRef = useRef<{ [key: number]: YouTubePlayer }>({});
  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(false);

  // Initialize concert time from initial master video or fallback to initialTime
  const initialConcertTime = useMemo(() => {
    const m = videos.find(v => v.id === masterId && !v.is_unavailable) || videos.find(v => !v.is_unavailable) || videos[0];
    return m ? getMasterConcertTime(m, initialTime) : initialTime;
  }, [videos, masterId, initialTime]);

  const [currentConcertTime, setCurrentConcertTime] = useState<number>(initialConcertTime);
  const currentConcertTimeRef = useRef<number>(initialConcertTime);
  const lastReportedSecondRef = useRef<number>(Math.floor(initialConcertTime));
  const lastSeekTimeRef = useRef<{ [key: number]: number }>({});
  const slavePlaybackRatesRef = useRef<{ [key: number]: number }>({});
  const syncInterval = useRef<ReturnType<typeof setInterval> | null>(null);

  // Multi-Angle Barrier Synchronization & Start-on-Click States
  const [readyVideoIds, setReadyVideoIds] = useState<Set<number>>(new Set());
  const [warmupProgress, setWarmupProgress] = useState<number>(0);
  const [isReadyToPlay, setIsReadyToPlay] = useState(false);
  const [isBarrierReleased, setIsBarrierReleased] = useState(false);
  const isBarrierReleasedRef = useRef(false);
  const hasUserRequestedPlayRef = useRef(false);
  const mountTimeRef = useRef<number>(Date.now());
  const WARMUP_BUFFER_MS = 2000; // 2.0s pre-buffer settling period behind the curtain
  const MAX_SAFETY_TIMEOUT_MS = 4500; // 4.5s max safety fallback

  // Responsive layout, Touch Immersive Mode & Adaptive Mobile Decoder Budget states
  const [isDesktop, setIsDesktop] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 1024);
  const isDesktopRef = useRef(isDesktop);
  const [isLandscape, setIsLandscape] = useState(() => typeof window !== 'undefined' && window.innerWidth > window.innerHeight && window.innerWidth < 1024);
  const [showOverlay, setShowOverlay] = useState(false);
  const [manualMobileLiveIds, setManualMobileLiveIds] = useState<number[]>([]);
  const [stallPenalty, setStallPenalty] = useState(0);
  const bufferingTicksRef = useRef<{ [key: number]: number }>({});
  const overlayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const handleResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const desktop = w >= 1024;
      setIsDesktop(desktop);
      isDesktopRef.current = desktop;
      setIsLandscape(w > h && w < 1024);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, []);

  const triggerOverlay = useCallback(() => {
    setShowOverlay(true);
    if (overlayTimerRef.current) clearTimeout(overlayTimerRef.current);
    overlayTimerRef.current = setTimeout(() => {
      setShowOverlay(false);
    }, 3500);
  }, []);

  const toggleOverlay = useCallback(() => {
    setShowOverlay(prev => {
      if (!prev) {
        if (overlayTimerRef.current) clearTimeout(overlayTimerRef.current);
        overlayTimerRef.current = setTimeout(() => {
          setShowOverlay(false);
        }, 3500);
        return true;
      } else {
        if (overlayTimerRef.current) clearTimeout(overlayTimerRef.current);
        return false;
      }
    });
  }, []);

  useImperativeHandle(ref, () => ({
    getCurrentConcertTime: () => currentConcertTimeRef.current
  }));

  // Sync internal state when navigating between videos (e.g. clicking back/forward or promo/demote)
  useEffect(() => {
    if (isLoadingData || videos.length === 0) {
      setIsReadyToPlay(false);
      setIsPlaying(false);
      isPlayingRef.current = false;
      setReadyVideoIds(new Set());
      setWarmupProgress(0);
      isBarrierReleasedRef.current = false;
      setIsBarrierReleased(false);
      setManualMobileLiveIds([]);
      setStallPenalty(0);
      bufferingTicksRef.current = {};
      return;
    }

    const targetMaster = videos.find(v => !v.is_unavailable) || videos[0];
    if (targetMaster?.id && targetMaster.id !== masterId) {
      const newMaster = targetMaster;
      const newConcertTime = getMasterConcertTime(newMaster, initialTime);
      setMasterId(newMaster.id);
      setCurrentConcertTime(newConcertTime);
      currentConcertTimeRef.current = newConcertTime;
      setIsPlaying(false);
      isPlayingRef.current = false;
      setIsReadyToPlay(false);
      hasUserRequestedPlayRef.current = false;
      setReadyVideoIds(new Set());
      setWarmupProgress(0);
      setManualMobileLiveIds([]);
      setStallPenalty(0);
      bufferingTicksRef.current = {};
      slavePlaybackRatesRef.current = {};
      mountTimeRef.current = Date.now();
      isBarrierReleasedRef.current = false;
      setIsBarrierReleased(false);
    }
  }, [videos, masterId, initialTime, isLoadingData]);

  // Synchronize concert time once videos are loaded if not playing yet
  useEffect(() => {
    if (videos.length > 0 && !isPlaying && !isBarrierReleasedRef.current) {
      const m = videos.find(v => v.id === masterId && !v.is_unavailable) || videos.find(v => !v.is_unavailable) || videos[0];
      if (m) {
        const initTime = getMasterConcertTime(m, initialTime);
        setCurrentConcertTime(initTime);
        currentConcertTimeRef.current = initTime;
      }
    }
  }, [videos, masterId, initialTime, isPlaying]);

  // Per-video 90° rotation state (fixes sideways-uploaded 4K vertical fancams / "눕캠")
  const [videoRotations, setVideoRotations] = useState<Record<number, 0 | 90 | 180 | 270>>(() => {
    try {
      const saved = localStorage.getItem('video_rotations_v1');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const rotateVideo = useCallback((vid: number) => {
    setVideoRotations(prev => {
      const nextDeg = (((prev[vid] || 0) + 90) % 360) as 0 | 90 | 180 | 270;
      const updated = { ...prev, [vid]: nextDeg };
      try {
        localStorage.setItem('video_rotations_v1', JSON.stringify(updated));
      } catch {
        // Ignore storage errors
      }
      return updated;
    });
  }, []);

  // Per-video 9:16 pillarbox crop state (removes baked-in 16:9 black sidebars on vertical fancams)
  const [videoCrops, setVideoCrops] = useState<Record<number, boolean>>(() => {
    try {
      const saved = localStorage.getItem('video_crops_v1');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const toggleCropVideo = useCallback((vid: number) => {
    setVideoCrops(prev => {
      const updated = { ...prev, [vid]: !prev[vid] };
      try {
        localStorage.setItem('video_crops_v1', JSON.stringify(updated));
      } catch {
        // Ignore storage errors
      }
      return updated;
    });
  }, []);

  const isEffectiveVertical = useCallback(
    (v?: Video | null) => {
      if (!v) return false;
      return isVerticalVideo(v) || Boolean(videoCrops[v.id]);
    },
    [videoCrops]
  );

  // Desktop concurrent live angle cap (default 4 = Master + 3 Slaves to prevent visual overload)
  const [desktopMaxAngles, setDesktopMaxAngles] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('desktop_max_angles_v1');
      const parsed = saved ? parseInt(saved, 10) : 4;
      return [4, 6, 9, 99].includes(parsed) ? parsed : 4;
    } catch {
      return 4;
    }
  });

  const updateDesktopMaxAngles = useCallback((cap: number) => {
    setDesktopMaxAngles(cap);
    try {
      localStorage.setItem('desktop_max_angles_v1', String(cap));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const [pinnedDesktopSlaveIds, setPinnedDesktopSlaveIds] = useState<number[]>([]);

  const masterVideo: Video | undefined =
    videos.find(v => v.id === masterId && !v.is_unavailable) ||
    videos.find(v => !v.is_unavailable) ||
    videos[0];
  
  // Slave videos that cover the current timeframe
  const slaveVideos = useMemo(() => {
    if (!masterVideo) return [];
    const filtered = videos.filter(v => {
      if (v.id === masterId) return false;
      if (v.is_unavailable) return false;
      return isVideoActiveAtConcertTime(v, currentConcertTime, 15);
    });

    // Prioritize full single-song fancams (90s..450s) for large top-row mosaic slots,
    // then full concerts (>450s), then short clips (<90s) in lower rows.
    const tier = (v: Video) => {
      const d = v.duration && v.duration > 0 ? v.duration : 180;
      if (d >= 90 && d <= 450) return 0;
      if (d > 450) return 1;
      return 2;
    };
    return filtered.sort((a, b) => {
      const tDiff = tier(a) - tier(b);
      if (tDiff !== 0) return tDiff;
      const vDiff = (b.view_count || 0) - (a.view_count || 0);
      if (vDiff !== 0) return vDiff;
      return (b.duration || 0) - (a.duration || 0);
    });
  }, [videos, masterId, currentConcertTime, masterVideo]);

  // Keep a ref to the latest slave videos for the stable interval loop
  const slaveVideosRef = useRef(slaveVideos);
  useEffect(() => {
    slaveVideosRef.current = slaveVideos;
  }, [slaveVideos]);

  // Only show slave videos that are actually active at the CURRENT concert time
  const activeSlaveVideos = useMemo(() => {
    return slaveVideos.filter(v => {
      // 15s padding ensures fancams starting slightly after the intro are visible and pre-buffered from second 0
      return getLocalVideoTime(v, currentConcertTime, 15) !== null;
    });
  }, [slaveVideos, currentConcertTime]);

  // Desktop concurrent live cap: show at most (desktopMaxAngles - 1) live slaves, rest in lightweight standby strip
  const { visibleDesktopSlaves, standbyDesktopSlaves, visibleDesktopSlaveIdSet } = useMemo(() => {
    const maxSlaves = desktopMaxAngles >= 99 ? activeSlaveVideos.length : Math.max(1, desktopMaxAngles - 1);
    const activeById = new Map(activeSlaveVideos.map(v => [v.id, v]));
    const visible: Video[] = [];
    const seen = new Set<number>();

    // Most recently pinned standby angles get top priority
    for (let i = pinnedDesktopSlaveIds.length - 1; i >= 0 && visible.length < maxSlaves; i--) {
      const v = activeById.get(pinnedDesktopSlaveIds[i]);
      if (v && !seen.has(v.id)) {
        visible.push(v);
        seen.add(v.id);
      }
    }
    for (const v of activeSlaveVideos) {
      if (visible.length >= maxSlaves) break;
      if (!seen.has(v.id)) {
        visible.push(v);
        seen.add(v.id);
      }
    }
    const standby = activeSlaveVideos.filter(v => !seen.has(v.id));
    return {
      visibleDesktopSlaves: visible,
      standbyDesktopSlaves: standby,
      visibleDesktopSlaveIdSet: seen,
    };
  }, [activeSlaveVideos, desktopMaxAngles, pinnedDesktopSlaveIds]);

  const pinDesktopSlave = useCallback((videoId: number) => {
    delete slaveMountOptsRef.current[videoId];
    setPinnedDesktopSlaveIds(prev => [...prev.filter(id => id !== videoId), videoId]);
  }, []);

  const baseMobileGroups = useMemo(() => {
    return packMobileTiles(masterVideo, activeSlaveVideos, isLandscape);
  }, [masterVideo, activeSlaveVideos, isLandscape]);

  // Adaptive Mobile Hardware Decoder Budget: dynamically sizes live slave cap based on device specs and runtime buffering
  const adaptiveMobileSlaveCap = useMemo(() => {
    return getAdaptiveMobileSlaveCap(baseMobileGroups, { stallPenalty });
  }, [baseMobileGroups, stallPenalty]);

  const mobileLiveSlaveIds = useMemo(() => {
    return getMobileLiveSlaveIds(baseMobileGroups, manualMobileLiveIds, adaptiveMobileSlaveCap);
  }, [baseMobileGroups, manualMobileLiveIds, adaptiveMobileSlaveCap]);

  // Pack live slaves into top rows right below Master, and push non-playing standby slaves to bottom rows
  const mobileGroups = useMemo(() => {
    return packMobileLiveAndStandbyTiles(
      masterVideo,
      activeSlaveVideos,
      isLandscape,
      mobileLiveSlaveIds,
      manualMobileLiveIds
    );
  }, [masterVideo, activeSlaveVideos, isLandscape, mobileLiveSlaveIds, manualMobileLiveIds]);

  const slaveMountOptsRef = useRef<{ [key: number]: any }>({});

  const activateMobileLiveSlave = useCallback((videoId: number) => {
    triggerOverlay();
    // Clear cached mount opts for this video so it mounts at the current concert timestamp
    delete slaveMountOptsRef.current[videoId];
    setManualMobileLiveIds(prev => [...prev.filter(id => id !== videoId), videoId]);

    if (isBarrierReleasedRef.current) {
      isPlayingRef.current = true;
      setIsPlaying(true);
      const masterPlayer = masterId !== undefined ? playersRef.current[masterId] : undefined;
      if (masterPlayer && typeof masterPlayer.playVideo === 'function' && masterPlayer.getIframe()) {
        try {
          masterPlayer.playVideo();
        } catch {}
      }
    }
  }, [triggerOverlay, masterId]);

  // Clean up detached player references when mobile or desktop slave tiles transition to standby mode
  useEffect(() => {
    const activeIds = isDesktop ? visibleDesktopSlaveIdSet : mobileLiveSlaveIds;
    Object.keys(playersRef.current).forEach(idStr => {
      const id = parseInt(idStr, 10);
      if (id !== masterId && !activeIds.has(id)) {
        delete playersRef.current[id];
        delete slavePlaybackRatesRef.current[id];
        delete slaveMountOptsRef.current[id];
      }
    });
  }, [isDesktop, masterId, mobileLiveSlaveIds, visibleDesktopSlaveIdSet]);

  // Target initial video IDs that must be ready before simultaneous start
  const initialActiveSlaveIds = useMemo(() => {
    if (!masterVideo) return [];
    const initConcertTime = getMasterConcertTime(masterVideo, initialTime);
    const activeAtInit = videos
      .filter(v => v.id !== masterId && !v.is_unavailable && isVideoActiveAtConcertTime(v, initConcertTime, 15));

    if (!isDesktop) {
      return activeAtInit
        .filter(v => mobileLiveSlaveIds.has(v.id))
        .map(v => v.id);
    }

    return activeAtInit
      .slice(0, 4)
      .map(v => v.id);
  }, [videos, masterId, masterVideo, initialTime, isDesktop, mobileLiveSlaveIds]);

  const targetVideoIds = useMemo(() => {
    return masterVideo ? [masterVideo.id, ...initialActiveSlaveIds] : [];
  }, [masterVideo, initialActiveSlaveIds]);

  // Synchronously re-align all players and release barrier for playback
  const releaseBarrier = useCallback(() => {
    if (isBarrierReleasedRef.current) return;
    isBarrierReleasedRef.current = true;
    setIsBarrierReleased(true);

    const initConcertTime = masterVideo ? getMasterConcertTime(masterVideo, initialTime) : initialTime;
    const allPlayers = playersRef.current;
    const masterPlayer = masterId ? allPlayers[masterId] : undefined;
    const now = Date.now();

    // Re-align master player to exact start timestamp only if needed (preserves pre-buffer) and unmute if permitted
    if (masterPlayer && typeof masterPlayer.seekTo === 'function' && masterPlayer.getIframe()) {
      try {
        const currentMasterPos = typeof masterPlayer.getCurrentTime === 'function' ? masterPlayer.getCurrentTime() : -999;
        if (Math.abs(currentMasterPos - initialTime) > 1.5) {
          masterPlayer.seekTo(initialTime, true);
        }
        if (!isMuted) {
          masterPlayer.unMute();
        }
        masterPlayer.playVideo();
      } catch (err) {
        console.warn('Error starting master player:', err);
      }
    }

    // Start all mounted slave players; avoid redundant seekTo if already pre-positioned by freezeAtStartPosition
    slaveVideosRef.current.forEach(slave => {
      const slavePlayer = allPlayers[slave.id];
      if (slavePlayer && typeof slavePlayer.playVideo === 'function' && slavePlayer.getIframe()) {
        try {
          const targetSlaveTime = getLocalVideoTime(slave, initConcertTime, 0);
          slavePlayer.mute();
          if (targetSlaveTime !== null && targetSlaveTime >= 0) {
            const currentSlavePos = typeof slavePlayer.getCurrentTime === 'function' ? slavePlayer.getCurrentTime() : -999;
            lastSeekTimeRef.current[slave.id] = now;
            if (Math.abs(currentSlavePos - targetSlaveTime) > 1.5) {
              slavePlayer.seekTo(targetSlaveTime, true);
            }
          }
          slavePlayer.playVideo();
        } catch (err) {
          console.warn(`Error starting slave player ${slave.id}:`, err);
        }
      }
    });

    isPlayingRef.current = true;
    setIsPlaying(true);
  }, [masterId, masterVideo, initialTime, isMuted]);

  // Pre-buffer and freeze all players at initial timestamps, revealing the Play button
  const freezeAtStartPosition = useCallback(() => {
    if (isLoadingData || !masterVideo || isReadyToPlay || isBarrierReleasedRef.current) return;

    const initConcertTime = masterVideo ? getMasterConcertTime(masterVideo, initialTime) : initialTime;
    const allPlayers = playersRef.current;
    const masterPlayer = masterId ? allPlayers[masterId] : undefined;
    const now = Date.now();

    if (masterPlayer && typeof masterPlayer.pauseVideo === 'function' && masterPlayer.getIframe()) {
      try {
        masterPlayer.pauseVideo();
        masterPlayer.seekTo(initialTime, true);
      } catch (err) {}
    }

    slaveVideosRef.current.forEach(slave => {
      const slavePlayer = allPlayers[slave.id];
      if (slavePlayer && typeof slavePlayer.pauseVideo === 'function' && slavePlayer.getIframe()) {
        try {
          const targetSlaveTime = getLocalVideoTime(slave, initConcertTime, 0);
          if (targetSlaveTime !== null && targetSlaveTime >= 0) {
            lastSeekTimeRef.current[slave.id] = now;
            slavePlayer.pauseVideo();
            slavePlayer.seekTo(targetSlaveTime, true);
          }
        } catch (err) {}
      }
    });

    setIsReadyToPlay(true);

    if (hasUserRequestedPlayRef.current) {
      releaseBarrier();
    }
  }, [isLoadingData, masterId, masterVideo, initialTime, isReadyToPlay, releaseBarrier]);

  const handleStartPlayback = useCallback(() => {
    if (isLoadingData || !masterVideo || isBarrierReleasedRef.current) return;
    if (isReadyToPlay) {
      releaseBarrier();
    } else {
      hasUserRequestedPlayRef.current = true;
      if (targetVideoIds.length > 0 && targetVideoIds.every(id => readyVideoIds.has(id))) {
        freezeAtStartPosition();
      }
    }
  }, [isLoadingData, masterVideo, isReadyToPlay, releaseBarrier, targetVideoIds, readyVideoIds, freezeAtStartPosition]);

  const handleReady = useCallback((e: YouTubeEvent, videoId: number) => {
    if (e.target && e.target.getIframe()) {
      playersRef.current[videoId] = e.target;
      setPlayers(prev => ({ ...prev, [videoId]: e.target }));

      // Ensure all videos seek to exact target time and start muted background pre-buffering
      try {
        e.target.mute();
        const now = Date.now();
        const referenceConcertTime = isBarrierReleasedRef.current
          ? currentConcertTimeRef.current
          : (masterVideo ? getMasterConcertTime(masterVideo, initialTime) : initialTime);

        if (videoId === masterId) {
          if (initialTime > 0 && !isBarrierReleasedRef.current) {
            e.target.seekTo(initialTime, true);
          }
          e.target.playVideo();
        } else {
          // On mobile, request lower stream resolution for small slave tiles to save hardware decoder bandwidth
          if (!isDesktopRef.current && typeof (e.target as any).setPlaybackQuality === 'function') {
            try {
              (e.target as any).setPlaybackQuality('small');
            } catch {}
          }
          const slave = videos.find(v => v.id === videoId);
          if (slave) {
            const targetSlaveTime = getLocalVideoTime(slave, referenceConcertTime, 0);
            if (targetSlaveTime !== null && targetSlaveTime >= 0) {
              lastSeekTimeRef.current[videoId] = now;
              e.target.seekTo(targetSlaveTime, true);
            }
          }
          if (!isBarrierReleasedRef.current || isPlayingRef.current) {
            e.target.playVideo();
          } else {
            e.target.pauseVideo();
          }
        }
      } catch (err) {}

      setReadyVideoIds(prev => {
        const next = new Set(prev);
        next.add(videoId);
        return next;
      });
    }
  }, [masterId, masterVideo, initialTime, videos]);

  // Warmup and freeze ready check: once all initial angles buffer + warmup time elapsed
  useEffect(() => {
    if (isLoadingData || !masterVideo || isReadyToPlay || isBarrierReleasedRef.current) return;

    const allReady = targetVideoIds.length > 0 && targetVideoIds.every(id => readyVideoIds.has(id));
    if (allReady) {
      const elapsed = Date.now() - mountTimeRef.current;
      const remainingWarmup = Math.max(0, WARMUP_BUFFER_MS - elapsed);

      const warmupTimer = setTimeout(() => {
        freezeAtStartPosition();
      }, remainingWarmup);

      return () => clearTimeout(warmupTimer);
    }
  }, [isLoadingData, masterVideo, readyVideoIds, targetVideoIds, freezeAtStartPosition, isReadyToPlay]);

  // Fallback safety timeout: after 4.5s, ready to play even if network had slight jitter
  useEffect(() => {
    if (isLoadingData || !masterVideo) return;

    const timer = setTimeout(() => {
      if (!isReadyToPlay && !isBarrierReleasedRef.current) {
        freezeAtStartPosition();
      }
    }, MAX_SAFETY_TIMEOUT_MS);

    return () => clearTimeout(timer);
  }, [isLoadingData, masterVideo, freezeAtStartPosition, isReadyToPlay]);

  // Stable sync loop with Buffering Guard, Smooth PlaybackRate Catch-Up & Seek Cooldown
  useEffect(() => {
    syncInterval.current = setInterval(() => {
      if (masterId === undefined) return;
      const masterPlayer = playersRef.current[masterId];
      if (!masterPlayer || typeof masterPlayer.getCurrentTime !== 'function' || !masterPlayer.getIframe()) return;

      const masterLocalTime = masterPlayer.getCurrentTime();
      const newConcertTime = masterVideo ? getMasterConcertTime(masterVideo, masterLocalTime) : masterLocalTime;
      
      currentConcertTimeRef.current = newConcertTime;

      // Only trigger React state re-render when active angle membership changes or every 4s
      // Prevents 1Hz component tree re-renders from stalling mobile video decoding
      const currentSec = Math.floor(newConcertTime);
      if (currentSec !== lastReportedSecondRef.current) {
        const prevTime = lastReportedSecondRef.current;
        const membershipChanged = videos.some(
          v =>
            v.id !== masterId &&
            !v.is_unavailable &&
            isVideoActiveAtConcertTime(v, newConcertTime, 15) !== isVideoActiveAtConcertTime(v, prevTime, 15)
        );
        if (membershipChanged || Math.abs(currentSec - prevTime) >= 4) {
          lastReportedSecondRef.current = currentSec;
          setCurrentConcertTime(newConcertTime);
        }
      }

      if (!isPlaying || !isBarrierReleasedRef.current) return;

      const now = Date.now();
      const isMobileDevice = !isDesktopRef.current;

      // Use the ref to get the latest visible slaves without restarting the interval
      slaveVideosRef.current.forEach(slave => {
        const slavePlayer = playersRef.current[slave.id];
        if (slavePlayer && typeof slavePlayer.getCurrentTime === 'function' && slavePlayer.getIframe()) {
          const targetSlaveTime = getLocalVideoTime(slave, newConcertTime, 0);
          if (targetSlaveTime !== null && targetSlaveTime >= 0) {
            const slaveTime = slavePlayer.getCurrentTime();
            const lastSeek = lastSeekTimeRef.current[slave.id] || 0;
            const state = typeof slavePlayer.getPlayerState === 'function' ? slavePlayer.getPlayerState() : 1;
            const currentRate = slavePlaybackRatesRef.current[slave.id] || 1;

            // Adaptive mobile stream throttling: if a slave buffers continuously for >= 4.5s (9 ticks),
            // reduce mobile live slave cap by 1 so hardware decoder contention resolves automatically
            if (isMobileDevice) {
              if (state === 3) {
                const nextTicks = (bufferingTicksRef.current[slave.id] || 0) + 1;
                bufferingTicksRef.current[slave.id] = nextTicks;
                if (nextTicks >= 9) {
                  bufferingTicksRef.current = {};
                  setStallPenalty(prev => Math.min(prev + 1, 3));
                }
              } else if (state === 1) {
                bufferingTicksRef.current[slave.id] = 0;
              }
            }

            const syncAction = evaluateSlaveSyncAction({
              slaveTime,
              targetSlaveTime,
              playerState: state,
              msSinceLastSeek: now - lastSeek,
              isMobile: isMobileDevice,
              currentPlaybackRate: currentRate,
            });

            if (syncAction.shouldPlay) {
              slavePlayer.playVideo();
            }

            if (syncAction.targetPlaybackRate !== null && typeof slavePlayer.setPlaybackRate === 'function') {
              try {
                slavePlayer.setPlaybackRate(syncAction.targetPlaybackRate);
                slavePlaybackRatesRef.current[slave.id] = syncAction.targetPlaybackRate;
              } catch (err) {}
            }

            if (syncAction.shouldSeek) {
              lastSeekTimeRef.current[slave.id] = now;
              slavePlayer.seekTo(targetSlaveTime, true);
            }
          }
        }
      });
    }, 500);

    return () => {
      if (syncInterval.current) clearInterval(syncInterval.current);
    };
  }, [isPlaying, masterId, masterVideo, videos]);

  // Handle player cleanup only on unmount
  useEffect(() => {
    return () => { 
      setPlayers({}); 
      playersRef.current = {};
      slavePlaybackRatesRef.current = {};
    };
  }, []);

  const handlePlay = (e: YouTubeEvent) => {
    // Ensure we only process events from the master player
    if (masterId !== undefined && e.target === playersRef.current[masterId]) {
      isPlayingRef.current = true;
      setIsPlaying(true);
      if (isBarrierReleasedRef.current) {
        const currentMasterTime = typeof e.target.getCurrentTime === 'function' ? e.target.getCurrentTime() : 0;
        const concertTime = masterVideo ? getMasterConcertTime(masterVideo, currentMasterTime) : currentMasterTime;
        const now = Date.now();
        const seekThreshold = isDesktopRef.current ? 2.2 : 4.0;
        const seekCooldown = isDesktopRef.current ? 4000 : 8000;

        slaveVideos.forEach(slave => {
          const slavePlayer = playersRef.current[slave.id];
          if (slavePlayer && typeof slavePlayer.playVideo === 'function' && slavePlayer.getIframe()) {
            slavePlayer.playVideo();
            const targetSlaveTime = getLocalVideoTime(slave, concertTime, 0);
            if (targetSlaveTime !== null && targetSlaveTime >= 0) {
              const currentSlavePos = typeof slavePlayer.getCurrentTime === 'function' ? slavePlayer.getCurrentTime() : -999;
              const lastSeek = lastSeekTimeRef.current[slave.id] || 0;
              // Only seek on play resume if slave has drifted significantly and is outside seek cooldown
              if (Math.abs(currentSlavePos - targetSlaveTime) > seekThreshold && now - lastSeek >= seekCooldown) {
                lastSeekTimeRef.current[slave.id] = now;
                slavePlayer.seekTo(targetSlaveTime, true);
              }
            }
          }
        });
      }
    }
  };

  const handlePause = (e: YouTubeEvent) => {
    if (masterId !== undefined && e.target === playersRef.current[masterId]) {
      isPlayingRef.current = false;
      setIsPlaying(false);
      slaveVideos.forEach(slave => {
        const slavePlayer = playersRef.current[slave.id];
        if (slavePlayer && typeof slavePlayer.pauseVideo === 'function' && slavePlayer.getIframe()) {
          slavePlayer.pauseVideo();
        }
      });
    }
  };

  // Reflect master video to global active audio label
  useEffect(() => {
    if (masterVideo) {
      setActiveAudioSource(`Video #${masterVideo.id}`);
    }
  }, [masterVideo?.id]);

  useEffect(() => {
    // Enforce audio routing: Only master player is unmuted (when !isMuted), all others always muted
    Object.keys(playersRef.current).forEach(idStr => {
      const id = parseInt(idStr);
      const player = playersRef.current[id];
      if (player && typeof player.mute === 'function' && player.getIframe()) {
        if (id === masterId) {
          if (isMuted) {
            player.mute();
          } else {
            player.unMute();
          }
        } else {
          player.mute();
        }
      }
    });
  }, [masterId, players, isMuted]);

  const setAsMaster = (id: number) => {
    if (id === masterId) return;
    triggerOverlay();

    // Pause current master to avoid overlapping audio
    const oldMasterPlayer = masterId !== undefined ? playersRef.current[masterId] : undefined;
    if (oldMasterPlayer && typeof oldMasterPlayer.pauseVideo === 'function' && oldMasterPlayer.getIframe()) {
      oldMasterPlayer.pauseVideo();
    }

    // Calculate the target time for the new master video based on current concert time
    const newMaster = videos.find(v => v.id === id);
    const targetTime = newMaster ? (getLocalVideoTime(newMaster, currentConcertTimeRef.current, 0) ?? 0) : 0;

    // Crucial: Update URL first. Pushing to history allows the back button to work.
    // The ?t= param ensures the new video starts at the exact synchronized time.
    navigate(`/video/${id}?t=${Math.floor(targetTime)}`);

    setMasterId(id);
    isPlayingRef.current = false;
    setIsPlaying(false);
  };

  const optsMaster = useMemo(() => ({
    width: '100%',
    height: '100%',
    playerVars: {
      autoplay: 1 as const,
      mute: 1 as const, // Must be muted initially to guarantee mobile iOS/Android autoplay
      modestbranding: 1 as const,
      rel: 0 as const,
      start: initialTime,
      playsinline: 1 as const, // Crucial for iOS inline playback
    },
  }), [initialTime]);

  const slaveOptsMap = useMemo(() => {
    const map = new Map<number, any>();
    const initConcert = masterVideo ? getMasterConcertTime(masterVideo, initialTime) : initialTime;
    videos.forEach(v => {
      const targetTime = getLocalVideoTime(v, initConcert, 0) ?? 0;
      map.set(v.id, {
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: 1 as const,
          mute: 1 as const,
          modestbranding: 1 as const,
          rel: 0 as const,
          controls: 0 as const,
          disablekb: 1 as const,
          playsinline: 1 as const,
          start: Math.floor(targetTime),
        },
      });
    });
    return map;
  }, [videos, masterVideo?.id, initialTime]);

  const getSlaveOpts = useCallback((slaveVideo: Video) => {
    if (isBarrierReleasedRef.current) {
      if (!slaveMountOptsRef.current[slaveVideo.id]) {
        const currentTargetTime = getLocalVideoTime(slaveVideo, currentConcertTimeRef.current, 0) ?? 0;
        slaveMountOptsRef.current[slaveVideo.id] = {
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1 as const,
            mute: 1 as const,
            modestbranding: 1 as const,
            rel: 0 as const,
            controls: 0 as const,
            disablekb: 1 as const,
            playsinline: 1 as const,
            start: Math.floor(Math.max(0, currentTargetTime)),
          },
        };
      }
      return slaveMountOptsRef.current[slaveVideo.id];
    }

    return slaveOptsMap.get(slaveVideo.id) || {
      width: '100%',
      height: '100%',
      playerVars: {
        autoplay: 1 as const,
        mute: 1 as const,
        modestbranding: 1 as const,
        rel: 0 as const,
        controls: 0 as const,
        disablekb: 1 as const,
        playsinline: 1 as const,
        start: 0,
      },
    };
  }, [slaveOptsMap]);

  // Smoothly animate initial 0% -> 25% progress over ~3.5s while fetching archive & initializing iframes
  useEffect(() => {
    if (isReadyToPlay || isBarrierReleased) return;
    if (!isLoadingData && masterVideo && readyVideoIds.size > 0) return;

    const timer = setInterval(() => {
      setWarmupProgress(prev => (prev < 25 ? prev + 1 : 25));
    }, 140);

    return () => clearInterval(timer);
  }, [isLoadingData, masterVideo, readyVideoIds.size, isReadyToPlay, isBarrierReleased]);

  // Unified monotonic progress calculation (0% ~ 100%)
  const loadingProgress = useMemo(() => {
    if (isLoadingData || !masterVideo || readyVideoIds.size === 0) {
      return warmupProgress; // Phase 1: Smoothly fills 0% -> 25% during initial 3~4s fetch & iframe bootstrap
    }
    const totalTargets = Math.max(targetVideoIds.length, 1);
    const streamRatio = readyVideoIds.size / totalTargets;
    // Phase 2: Streams pre-buffering maps smoothly from 25% to 100%
    return Math.min(100, Math.max(warmupProgress, Math.round(25 + streamRatio * 75)));
  }, [isLoadingData, masterVideo, targetVideoIds.length, readyVideoIds.size, warmupProgress]);

  const loadingStatusText = useMemo(() => {
    if (isLoadingData || !masterVideo) {
      return 'Connecting to concert archive...';
    }
    const totalTargets = Math.max(targetVideoIds.length, 1);
    if (readyVideoIds.size === 0) {
      return `Initializing ${totalTargets} camera streams...`;
    }
    if (readyVideoIds.size < totalTargets) {
      return `Pre-buffering camera angles (${readyVideoIds.size} / ${totalTargets} ready)`;
    }
    return `Stabilizing multi-cam streams (${totalTargets} / ${totalTargets} ready)`;
  }, [isLoadingData, masterVideo, targetVideoIds.length, readyVideoIds.size]);

  const loadingSubText = useMemo(() => {
    if (isLoadingData || !masterVideo) {
      return 'Retrieving 360° stage coordinates...';
    }
    return 'Synchronizing timeline offsets...';
  }, [isLoadingData, masterVideo]);

  return (
    <div className="w-full rounded-none sm:rounded-3xl overflow-hidden shadow-2xl border-0 sm:border border-slate-800 bg-slate-950 p-0 relative min-h-[380px] sm:min-h-[500px] flex flex-col">
      {/* Multi-Angle Pre-Buffer & Play Overlay Screen */}
      <div 
        className={`absolute inset-0 z-50 bg-slate-950 flex flex-col items-center justify-center p-6 text-center select-none transition-opacity duration-500 ${
          isBarrierReleased ? 'opacity-0 pointer-events-none' : 'opacity-100 pointer-events-auto'
        }`}
      >
        {isLoadingData || !masterVideo || !isReadyToPlay ? (
          /* Pre-buffering Loading State */
          <div className="flex flex-col items-center max-w-md w-full">
            <div className="relative flex items-center justify-center mb-5">
              <div className="w-16 h-16 rounded-full border-2 border-twice-magenta/20 border-t-twice-magenta animate-spin"></div>
              <Sparkles className="w-6 h-6 text-twice-apricot absolute animate-pulse" />
            </div>
            <div className="text-white text-base sm:text-lg font-black tracking-wider mb-1.5 flex items-center gap-2">
              <span>SYNCHRONIZING MULTI-ANGLES</span>
            </div>
            <div className="text-xs sm:text-sm text-gray-400 font-medium max-w-sm">
              {loadingStatusText}
            </div>
            {/* Animated buffer warmup progress bar */}
            <div className="w-60 sm:w-72 h-1.5 bg-slate-900 rounded-full mt-5 overflow-hidden shadow-inner border border-slate-800">
              <div 
                className="h-full bg-gradient-to-r from-twice-magenta via-twice-apricot to-twice-magenta transition-all duration-500 ease-out"
                style={{ width: `${loadingProgress}%` }}
              ></div>
            </div>
            <div className="text-[11px] text-gray-500 mt-2.5 flex items-center justify-between w-60 sm:w-72 px-0.5">
              <span className="flex items-center gap-1.5 truncate">
                <span className="w-1.5 h-1.5 rounded-full bg-twice-apricot animate-ping shrink-0"></span>
                <span className="truncate">{loadingSubText}</span>
              </span>
              <span className="font-mono font-bold text-gray-400 text-[10px] shrink-0 ml-2">{loadingProgress}%</span>
            </div>
          </div>
        ) : (
          /* Ready-to-Play State with Prominent Play Button */
          <div className="flex flex-col items-center animate-in fade-in zoom-in-95 duration-300">
            <button 
              onClick={handleStartPlayback}
              className="group flex flex-col items-center gap-4 transition-transform active:scale-95 cursor-pointer outline-none"
              title="Start Synchronized Playback"
            >
              <div className="relative flex items-center justify-center">
                {/* Ambient breathing aura */}
                <div className="absolute w-28 h-28 rounded-full bg-gradient-to-tr from-twice-magenta via-pink-500 to-twice-apricot opacity-40 blur-2xl animate-pulse group-hover:opacity-80 transition-opacity" />
                
                {/* Glowing play circle */}
                <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-gradient-to-tr from-twice-magenta via-pink-500 to-twice-apricot p-1 shadow-[0_0_35px_rgba(255,25,136,0.5)] group-hover:shadow-[0_0_55px_rgba(255,25,136,0.8)] group-hover:scale-105 transition-all flex items-center justify-center">
                  <div className="w-full h-full rounded-full bg-slate-950/70 backdrop-blur-md flex items-center justify-center border border-white/30 group-hover:bg-slate-950/40 transition-colors">
                    <Play className="w-9 h-9 sm:w-11 sm:h-11 text-white fill-white ml-1.5 group-hover:scale-110 transition-transform" />
                  </div>
                </div>
              </div>

              <div className="flex flex-col items-center gap-1.5 mt-2">
                <span className="text-white text-lg sm:text-2xl font-black tracking-wider uppercase group-hover:text-twice-apricot transition-colors">
                  START MULTI-CAM
                </span>
                <span className="text-xs sm:text-sm text-twice-apricot/90 font-bold tracking-wide">
                  {Math.max(targetVideoIds.length, 1)} Camera Angles Synchronized & Ready • Click to Play
                </span>
              </div>
            </button>
          </div>
        )}
      </div>

      {/* Dedicated Master Video Top Control Bar (Non-overlapping, directly above video wall) */}
      <div className="w-full px-3.5 sm:px-4 py-2 sm:py-2.5 bg-slate-900/90 border-b border-slate-800/80 flex items-center justify-between z-20 shrink-0 select-none">
        <div className="flex items-center gap-2.5 min-w-0 pr-3">
          <span className="bg-twice-magenta text-white px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider shrink-0 shadow">
            MASTER
          </span>
          <span className="text-white text-xs sm:text-sm font-bold truncate">
            {masterVideo?.title || 'TWICE Fancam Archive'}
          </span>
          {masterVideo?.songs?.[0]?.name && (
            <span className="text-twice-apricot text-xs font-semibold shrink-0 hidden sm:inline">
              • {masterVideo.songs[0].name}
            </span>
          )}
          {masterVideo?.members && masterVideo.members.length > 0 && (
            <span className="text-gray-400 text-xs truncate hidden md:inline">
              • {masterVideo.members.join(', ')}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          {isDesktop && activeSlaveVideos.length > 0 && (
            <div className="hidden md:flex items-center gap-1 bg-slate-950/80 border border-slate-700/80 rounded-lg p-0.5 text-[10px] font-bold">
              <span className="px-1.5 text-gray-400 uppercase tracking-wider">
                {1 + visibleDesktopSlaves.length}/{1 + activeSlaveVideos.length}
              </span>
              {[
                { cap: 4, label: '4' },
                { cap: 6, label: '6' },
                { cap: 9, label: '9' },
                { cap: 99, label: 'ALL' },
              ].map(({ cap, label }) => (
                <button
                  key={cap}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    updateDesktopMaxAngles(cap);
                  }}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    desktopMaxAngles === cap
                      ? 'bg-twice-apricot text-black font-black'
                      : 'text-gray-400 hover:text-white'
                  }`}
                  title={`Show up to ${cap >= 99 ? 'all' : cap} simultaneous angles`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {masterVideo && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleCropVideo(masterVideo.id);
                }}
                className={`px-2 py-1 rounded-full border text-[10px] font-black transition-all flex items-center gap-1 cursor-pointer ${
                  videoCrops[masterVideo.id]
                    ? 'bg-twice-apricot text-black border-twice-apricot'
                    : 'bg-slate-800 hover:bg-slate-700 border-white/20 text-gray-200'
                }`}
                title="9:16 세로 크롭 토글 (가로 패딩 제거)"
              >
                <Crop className="w-3 h-3" />
                <span className="hidden sm:inline">9:16</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  rotateVideo(masterVideo.id);
                }}
                className="p-1.5 sm:p-2 bg-slate-800 hover:bg-slate-700 rounded-full border border-white/20 text-white transition-all hover:scale-105 active:scale-95 cursor-pointer"
                title={`마스터 90° 회전 (${videoRotations[masterVideo.id] || 0}°)`}
              >
                <RotateCw className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-gray-200" />
              </button>
            </>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation();
              toggleGlobalMute();
            }}
            className="p-1.5 sm:p-2 bg-slate-800 hover:bg-slate-700 rounded-full border border-white/20 text-white transition-all hover:scale-105 active:scale-95 cursor-pointer"
            title={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted ? (
              <VolumeX className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-red-400" />
            ) : (
              <Volume2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-twice-apricot" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile Adaptive Stream Limit & PC Recommendation Banner */}
      {!isDesktop && activeSlaveVideos.length > 0 && (
        <div className="w-full px-3.5 py-2 bg-slate-900/95 border-b border-slate-800/80 flex items-center justify-between gap-2 z-20 text-[11px] text-gray-300 select-none">
          <div className="flex items-center gap-2 min-w-0">
            <Monitor className="w-3.5 h-3.5 text-twice-apricot shrink-0" />
            <span className="leading-snug">
              모바일 기기 성능에 맞춰 동시 재생 수가 자동 조절됩니다 ({1 + mobileLiveSlaveIds.size}/{1 + activeSlaveVideos.length}개 활성).{' '}
              <strong className="text-twice-apricot font-bold">최대한 많은 영상을 동시에 재생하려면 PC 환경</strong>에서 시청해 주세요.
            </span>
          </div>
        </div>
      )}

      {isDesktop ? (
        /* Desktop Seamless Mosaic Video Wall (>= 1024px) */
        <div 
          className="w-full relative bg-black select-none overflow-hidden group/player"
        >

          {/* Seamless Mosaic Video Wall */}
          {(() => {
            const isMasterVertical = isEffectiveVertical(masterVideo);
            const verticalSlaves = visibleDesktopSlaves.filter(v => isEffectiveVertical(v));
            const horizontalSlaves = visibleDesktopSlaves.filter(v => !isEffectiveVertical(v));

            const renderMasterPlayer = () =>
              masterVideo ? (
                <UnifiedVideoPlayer
                  key={`master-${masterVideo.id}`}
                  videoId={masterVideo.youtube_id}
                  videoUrl={masterVideo.url}
                  opts={optsMaster}
                  rotation={videoRotations[masterVideo.id] || 0}
                  cropVertical={Boolean(videoCrops[masterVideo.id])}
                  onReady={(e) => handleReady(e, masterVideo.id)}
                  onPlay={handlePlay}
                  onPause={handlePause}
                  className="w-full h-full absolute inset-0"
                  iframeClassName="w-full h-full block"
                />
              ) : null;

            const renderDesktopExtraRows = (extraH: Video[], extraV: Video[], keyPrefix: string) => {
              const rows = packDesktopExtraRows(extraH, extraV);
              if (rows.length === 0) return null;
              return rows.map((row) => (
                <div
                  key={`${keyPrefix}-${row.id}`}
                  className="grid gap-0.5 w-full bg-slate-950"
                  style={{ gridTemplateColumns: row.gridTemplateColumns }}
                >
                  {row.items.map((item) => (
                    <SlaveVideoTile
                      key={`${keyPrefix}-tile-${item.video.id}`}
                      video={item.video}
                      opts={getSlaveOpts(item.video)}
                      onReady={handleReady}
                      onSelectMaster={setAsMaster}
                      rotations={videoRotations}
                      onRotate={rotateVideo}
                      crops={videoCrops}
                      onToggleCrop={toggleCropVideo}
                      aspectClass={item.isVertical ? 'aspect-[9/16]' : 'aspect-video'}
                      compact={row.compact}
                      badgeText="SET MASTER"
                    />
                  ))}
                  {row.hasTrailingSpacer && <div className="bg-slate-950" aria-hidden="true" />}
                </div>
              ));
            };

            const renderStandbyStrip = () => {
              if (standbyDesktopSlaves.length === 0) return null;
              const nextCap = desktopMaxAngles < 6 ? 6 : desktopMaxAngles < 9 ? 9 : 99;
              return (
                <div className="w-full bg-slate-950 border-t border-slate-800/80 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2 text-[11px] font-bold text-gray-300">
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[9px] font-black text-twice-apricot uppercase tracking-wider">
                        STANDBY
                      </span>
                      <span>
                        대기 중인 동기화 앵글 <strong className="text-white">{standbyDesktopSlaves.length}개</strong> (클릭하면 라이브 화면으로 교체)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateDesktopMaxAngles(nextCap)}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-black text-twice-apricot transition-colors cursor-pointer shrink-0"
                    >
                      {nextCap >= 99 ? '전체 동시 재생' : `동시 재생 ${nextCap}개로 늘리기`}
                    </button>
                  </div>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {standbyDesktopSlaves.map((video) => (
                      <div
                        key={`desktop-standby-${video.id}`}
                        onClick={() => pinDesktopSlave(video.id)}
                        className="group/sb relative shrink-0 w-44 aspect-video rounded-md overflow-hidden bg-slate-900 border border-slate-800 hover:border-twice-apricot/80 cursor-pointer transition-all"
                        title={`라이브 화면에 추가: ${video.title}`}
                      >
                        <img
                          src={video.thumbnail_url}
                          alt={video.title}
                          loading="lazy"
                          className="w-full h-full object-cover opacity-75 group-hover/sb:opacity-100 transition-opacity"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-black/40 p-1.5 flex flex-col justify-between">
                          <div className="flex items-center justify-between gap-1">
                            <span className="px-1 py-0.5 rounded bg-black/75 text-[8px] font-black text-twice-apricot">
                              {isEffectiveVertical(video) ? '9:16' : '16:9'}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setAsMaster(video.id);
                              }}
                              className="px-1.5 py-0.5 rounded bg-black/80 hover:bg-twice-apricot hover:text-black text-[8px] font-black text-white transition-colors cursor-pointer"
                            >
                              MASTER
                            </button>
                          </div>
                          <div className="text-[9px] text-gray-100 font-semibold line-clamp-1">
                            {video.title}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            };

            if (visibleDesktopSlaves.length === 0) {
              return (
                /* Standalone Master */
                <div className="w-full flex flex-col bg-slate-950">
                  <div
                    className={`${
                      isMasterVertical
                        ? 'h-[calc(100vh-140px)] min-h-[560px] max-h-[84vh] aspect-[9/16] mx-auto'
                        : 'aspect-video w-full'
                    } relative bg-black overflow-hidden`}
                  >
                    {renderMasterPlayer()}
                  </div>
                </div>
              );
            }

            // Vertical Master (9:16): Fill viewport height so vertical fancam is large & prominent,
            // with companion angles neatly filling the remaining width at the exact same viewport height.
            if (isMasterVertical) {
              const rightSlaves = visibleDesktopSlaves.slice(0, 4);
              const overflowSlaves = visibleDesktopSlaves.slice(4);
              const overflowH = overflowSlaves.filter(v => !isEffectiveVertical(v));
              const overflowV = overflowSlaves.filter(v => isEffectiveVertical(v));

              const rightVerts = rightSlaves.filter(v => isEffectiveVertical(v));
              const rightHoriz = rightSlaves.filter(v => !isEffectiveVertical(v));

              return (
                <div className="w-full flex flex-col space-y-0.5 bg-slate-950">
                  <div className="flex w-full gap-0.5 bg-slate-950 h-[calc(100vh-140px)] min-h-[560px] max-h-[84vh]">
                    {/* Full-viewport-height Vertical Master */}
                    <div className="h-full aspect-[9/16] shrink-0 relative bg-black overflow-hidden">
                      {renderMasterPlayer()}
                    </div>

                    {/* Companion Angles filling remaining viewport width */}
                    <div className="flex-1 h-full min-w-0 bg-slate-950 overflow-hidden">
                      {rightSlaves.length === 1 ? (
                        <SlaveVideoTile
                          key={`desktop-vmaster-r1-${rightSlaves[0].id}`}
                          video={rightSlaves[0]}
                          opts={getSlaveOpts(rightSlaves[0])}
                          onReady={handleReady}
                          onSelectMaster={setAsMaster}
                          rotations={videoRotations}
                          onRotate={rotateVideo}
                          crops={videoCrops}
                          onToggleCrop={toggleCropVideo}
                          aspectClass="w-full h-full"
                          badgeText="SET MASTER"
                        />
                      ) : rightSlaves.length === 2 ? (
                        <div
                          className={`grid ${
                            rightVerts.length === 2 ? 'grid-cols-2' : 'grid-rows-2'
                          } gap-0.5 w-full h-full bg-slate-950`}
                        >
                          {rightSlaves.map(video => (
                            <SlaveVideoTile
                              key={`desktop-vmaster-r2-${video.id}`}
                              video={video}
                              opts={getSlaveOpts(video)}
                              onReady={handleReady}
                              onSelectMaster={setAsMaster}
                              rotations={videoRotations}
                              onRotate={rotateVideo}
                              crops={videoCrops}
                              onToggleCrop={toggleCropVideo}
                              aspectClass="w-full h-full"
                              badgeText="SET MASTER"
                            />
                          ))}
                        </div>
                      ) : rightSlaves.length === 3 && rightVerts.length >= 1 && rightHoriz.length >= 2 ? (
                        <div className="grid grid-cols-[9fr_16fr] gap-0.5 w-full h-full bg-slate-950">
                          <SlaveVideoTile
                            key={`desktop-vmaster-r3v-${rightVerts[0].id}`}
                            video={rightVerts[0]}
                            opts={getSlaveOpts(rightVerts[0])}
                            onReady={handleReady}
                            onSelectMaster={setAsMaster}
                            rotations={videoRotations}
                            onRotate={rotateVideo}
                            crops={videoCrops}
                            onToggleCrop={toggleCropVideo}
                            aspectClass="w-full h-full"
                            badgeText="SET MASTER"
                          />
                          <div className="grid grid-rows-2 gap-0.5 w-full h-full bg-slate-950">
                            {rightHoriz.slice(0, 2).map(video => (
                              <SlaveVideoTile
                                key={`desktop-vmaster-r3h-${video.id}`}
                                video={video}
                                opts={getSlaveOpts(video)}
                                onReady={handleReady}
                                onSelectMaster={setAsMaster}
                                rotations={videoRotations}
                                onRotate={rotateVideo}
                                crops={videoCrops}
                                onToggleCrop={toggleCropVideo}
                                aspectClass="w-full h-full"
                                compact
                                badgeText="SET MASTER"
                              />
                            ))}
                          </div>
                        </div>
                      ) : rightSlaves.length === 3 ? (
                        <div className="grid grid-cols-2 grid-rows-2 gap-0.5 w-full h-full bg-slate-950">
                          <div className="col-span-2 w-full h-full">
                            <SlaveVideoTile
                              key={`desktop-vmaster-r3top-${rightSlaves[0].id}`}
                              video={rightSlaves[0]}
                              opts={getSlaveOpts(rightSlaves[0])}
                              onReady={handleReady}
                              onSelectMaster={setAsMaster}
                              rotations={videoRotations}
                              onRotate={rotateVideo}
                              crops={videoCrops}
                              onToggleCrop={toggleCropVideo}
                              aspectClass="w-full h-full"
                              badgeText="SET MASTER"
                            />
                          </div>
                          {rightSlaves.slice(1, 3).map(video => (
                            <SlaveVideoTile
                              key={`desktop-vmaster-r3bot-${video.id}`}
                              video={video}
                              opts={getSlaveOpts(video)}
                              onReady={handleReady}
                              onSelectMaster={setAsMaster}
                              rotations={videoRotations}
                              onRotate={rotateVideo}
                              crops={videoCrops}
                              onToggleCrop={toggleCropVideo}
                              aspectClass="w-full h-full"
                              compact
                              badgeText="SET MASTER"
                            />
                          ))}
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 grid-rows-2 gap-0.5 w-full h-full bg-slate-950">
                          {rightSlaves.map(video => (
                            <SlaveVideoTile
                              key={`desktop-vmaster-r4-${video.id}`}
                              video={video}
                              opts={getSlaveOpts(video)}
                              onReady={handleReady}
                              onSelectMaster={setAsMaster}
                              rotations={videoRotations}
                              onRotate={rotateVideo}
                              crops={videoCrops}
                              onToggleCrop={toggleCropVideo}
                              aspectClass="w-full h-full"
                              compact
                              badgeText="SET MASTER"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {renderDesktopExtraRows(overflowH, overflowV, 'desktop-vmaster-extra')}
                  {renderStandbyStrip()}
                </div>
              );
            }

            // Default 4-Angle Pure Horizontal Quad View (Master + 3 Horizontal Slaves = exact 1/4 screen each)
            if (visibleDesktopSlaves.length === 3 && verticalSlaves.length === 0) {
              return (
                <div className="w-full flex flex-col space-y-0.5 bg-slate-950">
                  <div className="grid grid-cols-2 gap-0.5 w-full bg-slate-950">
                    <div className="aspect-video relative bg-black w-full overflow-hidden">
                      {renderMasterPlayer()}
                    </div>
                    {horizontalSlaves.map(video => (
                      <SlaveVideoTile
                        key={`desktop-quad-${video.id}`}
                        video={video}
                        opts={getSlaveOpts(video)}
                        onReady={handleReady}
                        onSelectMaster={setAsMaster}
                        rotations={videoRotations}
                        onRotate={rotateVideo}
                        crops={videoCrops}
                        onToggleCrop={toggleCropVideo}
                        aspectClass="aspect-video"
                        badgeText="SET MASTER"
                      />
                    ))}
                  </div>
                  {renderStandbyStrip()}
                </div>
              );
            }

            // Mixed Orientation Desktop Mosaic: When Master is Horizontal (16:9) and vertical side videos exist
            if (verticalSlaves.length > 0) {
              let topRowGridClass = 'grid-cols-[256fr_81fr]';
              let extraVerticals: Video[] = [];
              let extraHorizontals: Video[] = [];

              if (verticalSlaves.length >= 1 && horizontalSlaves.length >= 2) {
                topRowGridClass = 'grid-cols-[256fr_81fr_128fr]';
                extraVerticals = verticalSlaves.slice(1);
                extraHorizontals = horizontalSlaves.slice(2);
              } else if (verticalSlaves.length >= 2) {
                topRowGridClass = 'grid-cols-[256fr_81fr_81fr]';
                extraVerticals = verticalSlaves.slice(2);
                extraHorizontals = horizontalSlaves;
              } else if (verticalSlaves.length === 1 && horizontalSlaves.length === 1) {
                topRowGridClass = 'grid-cols-[256fr_81fr_256fr]';
                extraVerticals = [];
                extraHorizontals = [];
              } else {
                topRowGridClass = 'grid-cols-[256fr_81fr]';
                extraVerticals = [];
                extraHorizontals = [];
              }

              return (
                <div className="w-full flex flex-col space-y-0.5 bg-slate-950">
                  <div className={`grid ${topRowGridClass} gap-0.5 w-full bg-slate-950`}>
                    {/* Master Column (256fr, 16:9 -> height 144fr) */}
                    <div className="aspect-video relative bg-black w-full overflow-hidden">
                      {renderMasterPlayer()}
                    </div>

                    {/* First Vertical Slave Column (81fr, 9:16 -> height 144fr) */}
                    <SlaveVideoTile
                      key={`desktop-slave-vert-0-${verticalSlaves[0].id}`}
                      video={verticalSlaves[0]}
                      opts={getSlaveOpts(verticalSlaves[0])}
                      onReady={handleReady}
                      onSelectMaster={setAsMaster}
                      rotations={videoRotations}
                      onRotate={rotateVideo}
                      crops={videoCrops}
                      onToggleCrop={toggleCropVideo}
                      aspectClass="aspect-[9/16]"
                      compact
                      badgeText="MASTER"
                    />

                    {/* Third Column: 2 Stacked Horizontals (128fr) OR 2nd Vertical (81fr) OR 1 Horizontal (256fr) */}
                    {horizontalSlaves.length >= 2 ? (
                      <div className="flex flex-col gap-0.5 w-full h-full bg-slate-950">
                        {horizontalSlaves.slice(0, 2).map(video => (
                          <SlaveVideoTile
                            key={`desktop-slave-mixed-h-${video.id}`}
                            video={video}
                            opts={getSlaveOpts(video)}
                            onReady={handleReady}
                            onSelectMaster={setAsMaster}
                            rotations={videoRotations}
                            onRotate={rotateVideo}
                            crops={videoCrops}
                            onToggleCrop={toggleCropVideo}
                            aspectClass="aspect-video flex-1"
                            compact
                          />
                        ))}
                      </div>
                    ) : verticalSlaves.length >= 2 ? (
                      <SlaveVideoTile
                        key={`desktop-slave-vert-1-${verticalSlaves[1].id}`}
                        video={verticalSlaves[1]}
                        opts={getSlaveOpts(verticalSlaves[1])}
                        onReady={handleReady}
                        onSelectMaster={setAsMaster}
                        rotations={videoRotations}
                        onRotate={rotateVideo}
                        crops={videoCrops}
                        onToggleCrop={toggleCropVideo}
                        aspectClass="aspect-[9/16]"
                        compact
                        badgeText="MASTER"
                      />
                    ) : horizontalSlaves.length === 1 ? (
                      <SlaveVideoTile
                        key={`desktop-slave-mixed-h1-${horizontalSlaves[0].id}`}
                        video={horizontalSlaves[0]}
                        opts={getSlaveOpts(horizontalSlaves[0])}
                        onReady={handleReady}
                        onSelectMaster={setAsMaster}
                        rotations={videoRotations}
                        onRotate={rotateVideo}
                        crops={videoCrops}
                        onToggleCrop={toggleCropVideo}
                        aspectClass="aspect-video"
                        compact
                      />
                    ) : null}
                  </div>

                  {/* Extra Slaves below top row: monotonic largest-to-compact exact-height mixed rows */}
                  {renderDesktopExtraRows(extraHorizontals, extraVerticals, 'desktop-slave-extra')}
                  {renderStandbyStrip()}
                </div>
              );
            }

            /* Pure Horizontal Video Wall (1, 2, or >3 horizontal slaves) */
            return (
              <div className="w-full flex flex-col space-y-0.5 bg-slate-950">
                {visibleDesktopSlaves.length === 1 ? (
                  <div className="grid grid-cols-2 gap-0.5 w-full bg-slate-950">
                    <div className="aspect-video relative bg-black w-full overflow-hidden">
                      {renderMasterPlayer()}
                    </div>
                    <SlaveVideoTile
                      video={visibleDesktopSlaves[0]}
                      opts={getSlaveOpts(visibleDesktopSlaves[0])}
                      onReady={handleReady}
                      onSelectMaster={setAsMaster}
                      rotations={videoRotations}
                      onRotate={rotateVideo}
                      crops={videoCrops}
                      onToggleCrop={toggleCropVideo}
                      aspectClass="aspect-video"
                    />
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-12 gap-0.5 w-full bg-slate-950">
                      {/* Master Column (8 cols) */}
                      <div className="col-span-8 aspect-video relative bg-black w-full overflow-hidden">
                        {renderMasterPlayer()}
                      </div>

                      {/* Right Slaves Column (4 cols: 2 stacked 16:9) */}
                      <div className="col-span-4 w-full h-full flex flex-col gap-0.5 bg-slate-950">
                        {visibleDesktopSlaves.slice(0, 2).map(video => (
                          <SlaveVideoTile
                            key={`desktop-slave-stack-${video.id}`}
                            video={video}
                            opts={getSlaveOpts(video)}
                            onReady={handleReady}
                            onSelectMaster={setAsMaster}
                            rotations={videoRotations}
                            onRotate={rotateVideo}
                            crops={videoCrops}
                            onToggleCrop={toggleCropVideo}
                            aspectClass="aspect-video flex-1"
                            compact
                          />
                        ))}
                      </div>
                    </div>

                    {/* Additional Angles (> 2 slaves): monotonic largest-to-compact rows */}
                    {visibleDesktopSlaves.length > 2 &&
                      renderDesktopExtraRows(visibleDesktopSlaves.slice(2), [], 'desktop-slave-extra-pure-h')}
                  </>
                )}
                {renderStandbyStrip()}
              </div>
            );
          })()}
        </div>
      ) : (
        /* Mobile / Tablet Smart Tile Mosaic Layout (< 1024px) with Touch HUD */
        <div 
          className="w-full relative bg-black select-none overflow-hidden"
          onClick={toggleOverlay}
        >
          {/* Dynamic Mosaic Video Groups */}
          <div className="w-full flex flex-col space-y-0.5 bg-black">
            {mobileGroups.map((group) => {
              if (group.type === 'master') {
                const tile = group.tiles[0];
                const isVertical = tile?.isVertical || Boolean(masterVideo && videoCrops[masterVideo.id]);
                return (
                  <div key={group.id} className="w-full flex flex-col relative bg-black">
                    <div className={`w-full relative bg-black overflow-hidden ${isVertical ? 'aspect-[9/16] max-h-[70vh] mx-auto' : 'aspect-video'}`}>
                      {masterVideo && (
                        <UnifiedVideoPlayer
                          key={`master-${masterVideo.id}`}
                          videoId={masterVideo.youtube_id}
                          videoUrl={masterVideo.url}
                          opts={optsMaster}
                          rotation={videoRotations[masterVideo.id] || 0}
                          cropVertical={Boolean(videoCrops[masterVideo.id])}
                          onReady={(e) => handleReady(e, masterVideo.id)}
                          onPlay={handlePlay}
                          onPause={handlePause}
                          className="w-full h-full absolute inset-0"
                          iframeClassName="w-full h-full block"
                        />
                      )}
                      {/* Master Touch HUD bottom info banner */}
                      <div
                        className={`absolute bottom-0 inset-x-0 z-20 p-2 bg-gradient-to-t from-black/90 via-black/50 to-transparent transition-opacity duration-300 pointer-events-none flex items-center justify-between text-[10px] text-gray-300 font-bold uppercase tracking-wider ${
                          showOverlay ? 'opacity-100' : 'opacity-0'
                        }`}
                      >
                        <span className="text-twice-magenta truncate max-w-[140px]">
                          {masterVideo?.members?.join(', ') || 'TWICE'}
                        </span>
                        <span className="text-twice-apricot truncate max-w-[140px]">
                          {masterVideo?.songs?.[0]?.name || 'Concert Song'}
                        </span>
                        <span className="text-gray-400 shrink-0">Offset: {masterVideo?.sync_offset || 0}s</span>
                      </div>
                    </div>
                  </div>
                );
              }

              const renderMobileTile = (tile: VideoTile) => {
                const video = tile.video;
                const isVert = tile.isVertical;
                const isLiveTile = tile.isMaster || mobileLiveSlaveIds.has(video.id);

                if (!isLiveTile) {
                  // Eco Standby Tile: Tapping tile body or LIVE ON promotes it to the top Live section and starts playing immediately
                  return (
                    <div
                      key={`tile-standby-${video.id}`}
                      className={`relative bg-slate-950 w-full overflow-hidden select-none cursor-pointer ${
                        isVert ? 'aspect-[9/16]' : 'aspect-video'
                      }`}
                      onClick={(e) => {
                        e.stopPropagation();
                        activateMobileLiveSlave(video.id);
                      }}
                    >
                      <img
                        src={video.thumbnail_url}
                        alt={video.title}
                        loading="lazy"
                        className="w-full h-full object-cover opacity-50"
                      />
                      <div className="absolute inset-0 z-20 flex flex-col justify-between p-2 bg-gradient-to-t from-black/90 via-black/45 to-black/60">
                        <div className="flex items-center justify-between gap-1">
                          <span className="px-1.5 py-0.5 rounded bg-black/80 border border-white/15 text-[8px] font-black text-twice-apricot uppercase tracking-wider">
                            STANDBY
                          </span>
                          <Link
                            to={`/video/${video.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="p-1.5 bg-black/75 rounded text-gray-200 hover:text-white active:scale-95 transition-transform"
                            title="Open Video Details"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </Link>
                        </div>

                        <div className="flex flex-wrap items-center justify-center gap-1.5 my-auto">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              activateMobileLiveSlave(video.id);
                            }}
                            className="bg-twice-apricot text-black px-3 py-1.5 rounded-full text-[10px] font-black shadow-lg flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
                            title="Play Live in Grid"
                          >
                            <Play className="w-3 h-3 fill-current" /> LIVE ON
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAsMaster(video.id);
                            }}
                            className="bg-slate-900/90 text-white border border-white/25 px-3 py-1.5 rounded-full text-[10px] font-black shadow-lg flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
                            title="Promote to Master"
                          >
                            <Maximize2 className="w-3 h-3" /> MASTER
                          </button>
                        </div>

                        <div className="bg-black/80 backdrop-blur-sm px-1.5 py-1 rounded text-[9px] text-gray-200 font-medium line-clamp-1 truncate">
                          {video.members && video.members.length > 0 ? `[${video.members.join(', ')}] ` : ''}
                          {video.title}
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={`tile-${video.id}`}
                    className={`relative bg-black w-full overflow-hidden ${
                      isVert ? 'aspect-[9/16]' : 'aspect-video'
                    }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerOverlay();
                    }}
                  >
                    <UnifiedVideoPlayer
                      key={tile.isMaster ? `master-${video.id}` : `slave-${video.id}`}
                      videoId={video.youtube_id}
                      videoUrl={video.url}
                      opts={tile.isMaster ? optsMaster : getSlaveOpts(video)}
                      rotation={videoRotations[video.id] || 0}
                      cropVertical={Boolean(videoCrops[video.id])}
                      onReady={(e) => handleReady(e, video.id)}
                      onPlay={tile.isMaster ? handlePlay : undefined}
                      onPause={tile.isMaster ? handlePause : undefined}
                      className="w-full h-full absolute inset-0 pointer-events-none"
                      iframeClassName="w-full h-full block"
                    />

                    {/* Touch Floating Overlay on each live slave tile */}
                    <div
                      className={`absolute inset-0 z-20 flex flex-col justify-between p-2 transition-opacity duration-300 bg-black/40 ${
                        showOverlay ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                      }`}
                    >
                      <div className="flex justify-end">
                        <Link
                          to={`/video/${video.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="p-1.5 bg-black/75 rounded text-gray-200 hover:text-white active:scale-95 transition-transform"
                          title="Open Video Details"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </Link>
                      </div>
                      <div className="flex flex-col items-center gap-1.5 my-auto">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAsMaster(video.id);
                          }}
                          className="bg-twice-apricot text-black px-3 py-1.5 rounded-full text-[10px] font-black shadow-lg flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
                        >
                          <Maximize2 className="w-3 h-3" /> SET MASTER
                        </button>
                      </div>
                      <div className="bg-black/80 backdrop-blur-sm p-1 rounded text-[9px] text-white font-medium line-clamp-1 truncate">
                        {video.title}
                      </div>
                    </div>
                  </div>
                );
              };

              // Slaves group (Vertical Trio, Mixed 9:16 + 16:9, Horizontal Pair, etc.)
              return (
                <div key={group.id} className="w-full flex flex-col">
                  {showOverlay && group.label && (
                    <div className="px-3 py-1 bg-black/80 backdrop-blur-sm text-[9px] font-black tracking-widest text-gray-400 uppercase border-y border-white/5 flex items-center justify-between">
                      <span>{group.label}</span>
                      {group.type === 'vertical_trio' && (
                        <span className="text-twice-magenta">3 CAM COMBINED (27:16)</span>
                      )}
                      {group.type === 'mixed_v1_h2' && (
                        <span className="text-twice-magenta">1 VERT + 2 HORIZ MOSAIC</span>
                      )}
                      {group.type === 'mixed_v1_h1' && (
                        <span className="text-twice-magenta">1 VERT + 1 HORIZ MOSAIC</span>
                      )}
                    </div>
                  )}
                  {group.type === 'mixed_v1_h2' && group.tiles.length === 3 ? (
                    <div className={`grid ${group.gridColsClass} gap-0.5 w-full bg-slate-950`}>
                      {renderMobileTile(group.tiles[0])}
                      <div className="flex flex-col gap-0.5 w-full h-full bg-slate-950">
                        {renderMobileTile(group.tiles[1])}
                        {renderMobileTile(group.tiles[2])}
                      </div>
                    </div>
                  ) : (
                    <div className={`grid ${group.gridColsClass} gap-0.5 w-full bg-slate-950`}>
                      {group.tiles.map(renderMobileTile)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {activeSlaveVideos.length === 0 && (
            <div className="py-6 text-center border-t border-slate-900 bg-black/40">
              <span className="text-[10px] font-black text-slate-700 uppercase tracking-widest">
                No Other Angles At Current Timestamp
              </span>
            </div>
          )}

          {/* Sticky Bottom Floating Sync HUD */}
          <div
            className={`sticky bottom-0 inset-x-0 z-30 px-3 py-2 bg-gradient-to-t from-black/95 via-black/70 to-transparent flex items-center justify-between text-[10px] transition-opacity duration-300 pointer-events-auto ${
              showOverlay ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <div className="flex items-center gap-1.5 text-twice-apricot font-black">
              <Sparkles className="w-3 h-3 text-twice-magenta" />
              <span>
                MULTI-ANGLE SYNC ACTIVE ({1 + mobileLiveSlaveIds.size}/{1 + activeSlaveVideos.length} LIVE)
              </span>
            </div>
            <span className="text-[9px] text-gray-400">Tap tile to show controls</span>
          </div>
        </div>
      )}
    </div>
  );
});

export default MultiAnglePlayer;
