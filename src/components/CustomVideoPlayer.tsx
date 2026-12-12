import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import Hls from 'hls.js';
import { AniSkipResult, PlayerSettings } from '../types/anime';
import {
  Play,
  Pause,
  Volume2,
  Volume1,
  VolumeX,
  Maximize,
  Minimize,
  RotateCcw,
  RotateCw,
  Check,
  PictureInPicture,
  Sparkles,
  AlertTriangle,
  Subtitles,
  SlidersHorizontal,
} from 'lucide-react';
import { SubtitleTrack } from '../services/animeApi';
import { getAnimeSubtitlePreference, saveAnimeSubtitlePreference } from '../services/storage';

interface CustomVideoPlayerProps {
  animeId?: number | string;
  src: string;
  title: string;
  poster?: string;
  initialTime?: number;
  tracks?: SubtitleTrack[];
  preferredAudio?: 'sub' | 'dub';
  skipData?: {
    op?: AniSkipResult;
    ed?: AniSkipResult;
    checked: boolean;
    loading: boolean;
  };
  settings: PlayerSettings;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onEnded?: () => void;
  onError?: (error: string) => void;
  onNextEpisode?: () => void;
  onPrevEpisode?: () => void;
  hasNextEpisode?: boolean;
  hasPrevEpisode?: boolean;
  onToggleTheater?: () => void;
  isTheaterMode?: boolean;
  controllerRef?: React.MutableRefObject<{ seekTo: (time: number) => void } | null>;
  isLightMode?: boolean;
}

function pickHlsAudioTrackIndex(
  audioTracks: Array<{ name?: string; lang?: string }>,
  mode?: 'sub' | 'dub'
): number {
  if (!audioTracks || audioTracks.length <= 1 || !mode) return -1;
  if (mode === 'dub') {
    return audioTracks.findIndex((t) => {
      const lang = (t.lang || '').toLowerCase();
      const name = (t.name || '').toLowerCase();
      return lang === 'en' || lang === 'eng' || /english|\bdub\b/.test(name);
    });
  }
  const jpnIdx = audioTracks.findIndex((t) => {
    const lang = (t.lang || '').toLowerCase();
    const name = (t.name || '').toLowerCase();
    return lang === 'ja' || lang === 'jpn' || /japanese|native|orig|\bsub\b/.test(name);
  });
  if (jpnIdx >= 0) return jpnIdx;
  return audioTracks.findIndex((t) => {
    const lang = (t.lang || '').toLowerCase();
    const name = (t.name || '').toLowerCase();
    return lang !== 'en' && lang !== 'eng' && !/english|\bdub\b/.test(name);
  });
}

export const CustomVideoPlayer: React.FC<CustomVideoPlayerProps> = ({
  animeId,
  src,
  title,
  poster,
  initialTime = 0,
  tracks = [],
  preferredAudio,
  skipData,
  settings,
  onTimeUpdate,
  onEnded,
  onError,
  onNextEpisode,
  onPrevEpisode,
  onToggleTheater,
  controllerRef,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const seekbarRef = useRef<HTMLDivElement>(null);
  const hideControlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Player state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPosition, setHoverPosition] = useState<number>(0);
  const [isDraggingSeekbar, setIsDraggingSeekbar] = useState(false);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [selectedSubtitle, setSelectedSubtitle] = useState<string>(() => getAnimeSubtitlePreference(animeId) || 'off');
  const [showSubtitlesMenu, setShowSubtitlesMenu] = useState(false);
  const [qualityLevels, setQualityLevels] = useState<
    Array<{ index: number; height: number; width: number; bitrate: number; label: string }>
  >([]);
  const [selectedQuality, setSelectedQuality] = useState<number>(-1); // -1 = Auto
  const [activeAutoHeight, setActiveAutoHeight] = useState<number | null>(null);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [skipNotification, setSkipNotification] = useState<string | null>(null);
  const [hasSkippedOp, setHasSkippedOp] = useState(false);
  const [hasSkippedEd, setHasSkippedEd] = useState(false);
  const [isPipAvailable, setIsPipAvailable] = useState(false);

  // Fullscreen fallback state for mobile/restricted environments
  const [isCssFullscreen, setIsCssFullscreen] = useState(false);

  // Gesture and Seek Feedback State
  const [seekFeedback, setSeekFeedback] = useState<{
    type: 'backward' | 'forward';
    key: number;
  } | null>(null);
  const seekFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mouseLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPointerTypeRef = useRef<string>('mouse');
  const lastTapRef = useRef<{
    time: number;
    x: number;
    y: number;
    zone: 'left' | 'right' | 'center';
    controlsWereVisible: boolean;
  } | null>(null);
  const pointerStateRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    startTime: number;
    isCancelled: boolean;
    pointerType: string;
  } | null>(null);
  const lastPointerUpTimeRef = useRef<number>(0);
  const showControlsRef = useRef<boolean>(true);
  const initialTimeRef = useRef<number>(initialTime);
  const preferredAudioRef = useRef(preferredAudio);
  const autoPlayRef = useRef<boolean>(settings.autoPlay ?? true);
  const lastPreferredSubRef = useRef<string | null>(null);
  const networkRetryCountRef = useRef<number>(0);
  const mediaRetryCountRef = useRef<number>(0);
  const [osdMessage, setOsdMessage] = useState<string | null>(null);
  const osdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flashOsd = useCallback((text: string) => {
    setOsdMessage(text);
    if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    osdTimerRef.current = setTimeout(() => {
      setOsdMessage((prev) => (prev === text ? null : prev));
    }, 1100);
  }, []);

  useEffect(() => {
    const nextAutoPlay = settings.autoPlay ?? true;
    const prevAutoPlay = autoPlayRef.current;
    autoPlayRef.current = nextAutoPlay;
    if (prevAutoPlay !== nextAutoPlay && videoRef.current) {
      if (nextAutoPlay && videoRef.current.paused) {
        videoRef.current.play().catch(() => {});
      } else if (!nextAutoPlay && !videoRef.current.paused) {
        videoRef.current.pause();
      }
    }
  }, [settings.autoPlay]);

  useEffect(() => {
    initialTimeRef.current = initialTime;
  }, [initialTime]);

  useEffect(() => {
    preferredAudioRef.current = preferredAudio;
    const hls = hlsRef.current;
    if (hls && hls.audioTracks && hls.audioTracks.length > 1) {
      const idx = pickHlsAudioTrackIndex(hls.audioTracks, preferredAudio);
      if (idx >= 0 && hls.audioTrack !== idx) {
        hls.audioTrack = idx;
      }
    }
  }, [preferredAudio]);

  // Check Picture-in-Picture support and clean up timers on unmount
  useEffect(() => {
    setIsPipAvailable(document.pictureInPictureEnabled ?? false);
    return () => {
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
      if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
      if (seekFeedbackTimerRef.current) clearTimeout(seekFeedbackTimerRef.current);
      if (mouseLeaveTimerRef.current) clearTimeout(mouseLeaveTimerRef.current);
      if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    };
  }, []);

  // Native capture-phase guard to block mobile browser long-press download / save context menus
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const blockNativeMenu = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };

    container.addEventListener('contextmenu', blockNativeMenu, { capture: true, passive: false });
    container.addEventListener('dragstart', blockNativeMenu, { capture: true, passive: false });
    container.addEventListener('selectstart', blockNativeMenu, { capture: true, passive: false });

    return () => {
      container.removeEventListener('contextmenu', blockNativeMenu, { capture: true });
      container.removeEventListener('dragstart', blockNativeMenu, { capture: true });
      container.removeEventListener('selectstart', blockNativeMenu, { capture: true });
    };
  }, []);

  // Format seconds into MM:SS or HH:MM:SS
  const formatTime = (seconds: number) => {
    if (!isFinite(seconds) || seconds < 0) return '00:00';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) {
      return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // Sync showControls ref synchronously
  useEffect(() => {
    showControlsRef.current = showControls;
  }, [showControls]);

  // Restart only the idle hide timer (keeps controls visible for 4 seconds, then auto-hides)
  const restartHideTimerOnly = useCallback(() => {
    if (hideControlsTimerRef.current) {
      clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    // Only auto-hide if actively playing, not scrubbing seekbar, and dropdown menus are closed
    if (isPlaying && !isDraggingSeekbar && !showSpeedMenu && !showSubtitlesMenu && !showQualityMenu) {
      hideControlsTimerRef.current = setTimeout(() => {
        setShowControls(false);
        setShowSpeedMenu(false);
        setShowSubtitlesMenu(false);
        setShowQualityMenu(false);
      }, 4000);
    }
  }, [isPlaying, isDraggingSeekbar, showSpeedMenu, showSubtitlesMenu, showQualityMenu]);

  // Reveal controls and start 4-second idle hide timer if playing
  const resetControlsTimer = useCallback(() => {
    setShowControls(true);
    restartHideTimerOnly();
  }, [restartHideTimerOnly]);

  // Desktop Mouse Handlers:
  // - Entering player shows controls immediately
  // - Moving mouse keeps controls visible and resets 4s timer
  // - Leaving player hides controls smoothly after 300ms transition (unless dragging seekbar or menus are open)
  const handleContainerMouseEnter = useCallback(() => {
    if (lastPointerTypeRef.current === 'touch') return;
    if (mouseLeaveTimerRef.current) {
      clearTimeout(mouseLeaveTimerRef.current);
      mouseLeaveTimerRef.current = null;
    }
    setShowControls(true);
    restartHideTimerOnly();
  }, [restartHideTimerOnly]);

  const handleContainerMouseMove = useCallback(() => {
    if (lastPointerTypeRef.current === 'touch') return;
    if (mouseLeaveTimerRef.current) {
      clearTimeout(mouseLeaveTimerRef.current);
      mouseLeaveTimerRef.current = null;
    }
    resetControlsTimer();
  }, [resetControlsTimer]);

  const handleContainerMouseLeave = useCallback(() => {
    if (lastPointerTypeRef.current === 'touch') return;
    if (mouseLeaveTimerRef.current) {
      clearTimeout(mouseLeaveTimerRef.current);
    }
    if (isDraggingSeekbar || showSpeedMenu || showSubtitlesMenu || showQualityMenu) {
      return;
    }
    mouseLeaveTimerRef.current = setTimeout(() => {
      setShowControls(false);
    }, 300);
  }, [isDraggingSeekbar, showSpeedMenu, showSubtitlesMenu, showQualityMenu]);

  // Keep controls visible and clear hide timer when menus are open or during seekbar dragging
  useEffect(() => {
    if (showSpeedMenu || showSubtitlesMenu || showQualityMenu || isDraggingSeekbar) {
      setShowControls(true);
      if (hideControlsTimerRef.current) {
        clearTimeout(hideControlsTimerRef.current);
        hideControlsTimerRef.current = null;
      }
    } else if (isPlaying) {
      restartHideTimerOnly();
    } else {
      // When paused, do not auto-hide, but preserve current visibility (whether shown or hidden)
      if (hideControlsTimerRef.current) {
        clearTimeout(hideControlsTimerRef.current);
        hideControlsTimerRef.current = null;
      }
    }
  }, [isPlaying, showSpeedMenu, showSubtitlesMenu, showQualityMenu, isDraggingSeekbar, restartHideTimerOnly]);

  // Handle video source loading with Hls.js or native HTML5
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    setErrorMessage(null);
    setCurrentTime(0);
    setHasSkippedOp(false);
    setHasSkippedEd(false);
    setQualityLevels([]);
    setSelectedQuality(-1);
    setActiveAutoHeight(null);
    networkRetryCountRef.current = 0;
    mediaRetryCountRef.current = 0;

    // Clean up previous HLS instance
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const isHls = src.includes('.m3u8') || src.includes('/hls');

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 90,
      });

      hlsRef.current = hls;
      hls.subtitleDisplay = false;
      hls.loadSource(src);
      hls.attachMedia(video);

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
        const list = data?.audioTracks || hls.audioTracks || [];
        if (list.length > 1 && preferredAudioRef.current) {
          const idx = pickHlsAudioTrackIndex(list, preferredAudioRef.current);
          if (idx >= 0 && hls.audioTrack !== idx) {
            hls.audioTrack = idx;
          }
        }
      });

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        if (hls.audioTracks && hls.audioTracks.length > 1 && preferredAudioRef.current) {
          const idx = pickHlsAudioTrackIndex(hls.audioTracks, preferredAudioRef.current);
          if (idx >= 0 && hls.audioTrack !== idx) {
            hls.audioTrack = idx;
          }
        }
        const rawLevels = (data?.levels || hls.levels || []).map((lvl: any, index: number) => {
          const height = Number(lvl.height) || 0;
          const bitrate = Number(lvl.bitrate) || 0;
          const label =
            height > 0
              ? `${height}p`
              : lvl.name || (bitrate > 0 ? `${Math.round(bitrate / 1000)}kbps` : `Level ${index + 1}`);
          return {
            index,
            height,
            width: Number(lvl.width) || 0,
            bitrate,
            label,
          };
        });

        // Deduplicate identical height labels keeping highest bitrate, sorted high -> low
        const seenHeights = new Map<string, (typeof rawLevels)[0]>();
        for (const lvl of rawLevels) {
          const existing = seenHeights.get(lvl.label);
          if (!existing || lvl.bitrate > existing.bitrate) {
            seenHeights.set(lvl.label, lvl);
          }
        }
        const sortedLevels = Array.from(seenHeights.values()).sort(
          (a, b) => b.height - a.height || b.bitrate - a.bitrate
        );
        setQualityLevels(sortedLevels);
        setSelectedQuality(-1);

        const resumeAt = initialTimeRef.current;
        if (resumeAt > 0) {
          video.currentTime = resumeAt;
        }
        if (autoPlayRef.current) {
          video.play().catch(() => {
            setIsPlaying(false);
          });
        } else {
          setIsPlaying(false);
          setShowControls(true);
        }
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        const lvl = hls.levels?.[data.level];
        if (lvl?.height) {
          setActiveAutoHeight(lvl.height);
        }
      });

      hls.on(Hls.Events.FRAG_LOADED, () => {
        networkRetryCountRef.current = 0;
        mediaRetryCountRef.current = 0;
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR:
              if (networkRetryCountRef.current < 2) {
                networkRetryCountRef.current += 1;
                hls.startLoad();
              } else {
                hls.destroy();
                setErrorMessage('Failed to load streaming media. Try refreshing source or switching server.');
                onError?.(data.details || 'HLS stream network error');
              }
              break;
            case Hls.ErrorTypes.MEDIA_ERROR:
              if (mediaRetryCountRef.current < 2) {
                mediaRetryCountRef.current += 1;
                hls.recoverMediaError();
              } else {
                hls.destroy();
                setErrorMessage('Media playback error. Try refreshing source or switching server.');
                onError?.(data.details || 'HLS stream media error');
              }
              break;
            default:
              hls.destroy();
              setErrorMessage('Failed to load streaming media. Try refreshing source or switching server.');
              onError?.(data.details || 'HLS stream playback error');
              break;
          }
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl') || !isHls) {
      video.src = src;
      const applyInitialSeek = () => {
        const resumeAt = initialTimeRef.current;
        if (resumeAt > 0) {
          try {
            video.currentTime = resumeAt;
          } catch {}
        }
        if (autoPlayRef.current) {
          video.play().catch(() => {
            setIsPlaying(false);
          });
        } else {
          setIsPlaying(false);
          setShowControls(true);
        }
      };
      if (video.readyState >= 1) {
        applyInitialSeek();
      } else {
        video.addEventListener('loadedmetadata', applyInitialSeek, { once: true });
      }
    } else {
      setErrorMessage('Your browser does not support HLS streaming.');
      onError?.('HLS not supported in this browser');
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [src, onError]);

  // Video event listeners
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handlePlay = () => {
      setIsPlaying(true);
      resetControlsTimer();
    };

    const handlePause = () => {
      setIsPlaying(false);
      setShowControls(true);
    };

    const handleTimeUpdate = () => {
      const current = video.currentTime;
      const dur = video.duration || 0;
      if (!isDraggingSeekbar) {
        setCurrentTime(current);
      }
      setDuration(dur);
      onTimeUpdate?.(current, dur);

      // Update buffer
      if (video.buffered.length > 0) {
        try {
          const end = video.buffered.end(video.buffered.length - 1);
          setBufferedEnd(end);
        } catch {
          // Ignore transient buffer errors
        }
      }

      // Check Auto Skip Intro
      if (skipData?.op && settings.autoSkipIntro && !hasSkippedOp) {
        const { startTime, endTime } = skipData.op.interval;
        if (current >= startTime && current < endTime) {
          video.currentTime = endTime;
          setHasSkippedOp(true);
          setSkipNotification('Skipped Opening Intro');
          setTimeout(() => setSkipNotification(null), 3000);
        }
      }

      // Check Auto Skip Outro
      if (skipData?.ed && settings.autoSkipOutro && !hasSkippedEd) {
        const { startTime, endTime } = skipData.ed.interval;
        if (current >= startTime && current < endTime) {
          video.currentTime = endTime;
          setHasSkippedEd(true);
          setSkipNotification('Skipped Ending Outro');
          setTimeout(() => setSkipNotification(null), 3000);
        }
      }
    };

    const handleLoadedMetadata = () => {
      setDuration(video.duration || 0);
      if (initialTime > 0 && Math.abs(video.currentTime - initialTime) > 1) {
        video.currentTime = initialTime;
      }
    };

    const handleEnded = () => {
      setIsPlaying(false);
      setShowControls(true);
      onEnded?.();
    };

    const handleError = () => {
      const err = video.error?.message || 'Video playback failed';
      setErrorMessage(err);
      onError?.(err);
    };

    video.addEventListener('play', handlePlay);
    video.addEventListener('pause', handlePause);
    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('loadedmetadata', handleLoadedMetadata);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('error', handleError);

    return () => {
      video.removeEventListener('play', handlePlay);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('timeupdate', handleTimeUpdate);
      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('error', handleError);
    };
  }, [skipData, settings, hasSkippedOp, hasSkippedEd, initialTime, isDraggingSeekbar, onTimeUpdate, onEnded, onError, resetControlsTimer]);

  // Fullscreen sync and screen orientation management
  useEffect(() => {
    const handleFullscreenChange = () => {
      const isFs = !!(
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        (document as any).msFullscreenElement ||
        (videoRef.current as any)?.webkitDisplayingFullscreen
      );

      if (!isFs) {
        setIsFullscreen(isCssFullscreen);
        if (!isCssFullscreen && window.screen?.orientation && 'unlock' in window.screen.orientation) {
          try {
            window.screen.orientation.unlock();
          } catch {}
        }
      } else {
        setIsFullscreen(true);
      }
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleFullscreenChange);

    const video = videoRef.current;
    if (video) {
      video.addEventListener('webkitbeginfullscreen', handleFullscreenChange);
      video.addEventListener('webkitendfullscreen', handleFullscreenChange);
    }

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
      document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
      if (video) {
        video.removeEventListener('webkitbeginfullscreen', handleFullscreenChange);
        video.removeEventListener('webkitendfullscreen', handleFullscreenChange);
      }
    };
  }, [isCssFullscreen]);

  // Visual seek indicator helper
  const triggerSeekIndicator = useCallback((type: 'backward' | 'forward') => {
    if (seekFeedbackTimerRef.current) {
      clearTimeout(seekFeedbackTimerRef.current);
    }
    setSeekFeedback({ type, key: Date.now() });
    seekFeedbackTimerRef.current = setTimeout(() => {
      setSeekFeedback(null);
    }, 700);
  }, []);

  // Controls actions
  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
    resetControlsTimer();
  }, [resetControlsTimer]);

  const seek = useCallback((timeInSeconds: number, keepVisibility = false) => {
    const video = videoRef.current;
    if (!video) return;
    const maxDur = duration > 0 ? duration : (video.duration || 0);
    const clamped = Math.max(0, Math.min(timeInSeconds, maxDur));
    video.currentTime = clamped;
    setCurrentTime(clamped);
    if (!keepVisibility) {
      resetControlsTimer();
    } else if (showControlsRef.current) {
      restartHideTimerOnly();
    }
  }, [duration, resetControlsTimer, restartHideTimerOnly]);

  useEffect(() => {
    if (!controllerRef) return;
    controllerRef.current = {
      seekTo: (time: number) => seek(time),
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, seek]);

  const handleSkipSeconds = useCallback((delta: number, keepVisibility = false) => {
    const video = videoRef.current;
    if (!video) return;
    const current = video.currentTime;
    const maxDur = duration > 0 ? duration : (video.duration || 0);
    const target = Math.max(0, Math.min(current + delta, maxDur));
    seek(target, keepVisibility);
    triggerSeekIndicator(delta < 0 ? 'backward' : 'forward');
  }, [duration, seek, triggerSeekIndicator]);

  const handleVolumeChange = (newVolume: number) => {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.max(0, Math.min(newVolume, 1));
    video.volume = clamped;
    setVolume(clamped);
    setIsMuted(clamped === 0);
    resetControlsTimer();
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    if (isMuted) {
      video.muted = false;
      setIsMuted(false);
      video.volume = volume || 1;
    } else {
      video.muted = true;
      setIsMuted(true);
    }
    resetControlsTimer();
  };

  const handleSpeedSelect = (speed: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = speed;
    setPlaybackRate(speed);
    setShowSpeedMenu(false);
    setShowQualityMenu(false);
    setShowSubtitlesMenu(false);
    resetControlsTimer();
  };

  const handleSelectQuality = (levelIndex: number) => {
    const hls = hlsRef.current;
    if (hls) {
      hls.currentLevel = levelIndex; // -1 enables ABR Auto, >= 0 locks resolution
    }
    setSelectedQuality(levelIndex);
    setShowQualityMenu(false);
    setShowSpeedMenu(false);
    setShowSubtitlesMenu(false);
    resetControlsTimer();
  };

  const applySubtitleSelection = useCallback((label: string) => {
    const video = videoRef.current;
    if (!video || !video.textTracks) return;
    for (let i = 0; i < video.textTracks.length; i++) {
      const tr = video.textTracks[i];
      if (label === 'off') {
        tr.mode = 'disabled';
      } else if (tr.label === label) {
        tr.mode = 'showing';
      } else {
        tr.mode = 'disabled';
      }
    }
  }, []);

  const prevSrcForSubRef = useRef<string>('');
  const prevAnimeIdForSubRef = useRef<number | string | undefined>(animeId);
  const userChangedSubRef = useRef<boolean>(false);

  // New anime starts with subtitles OFF; previously configured anime restores its saved ON/OFF choice
  useEffect(() => {
    if (!src) return;
    const animeChanged = prevAnimeIdForSubRef.current !== animeId;
    const srcChanged = prevSrcForSubRef.current !== src;

    if (animeChanged) {
      prevAnimeIdForSubRef.current = animeId;
      userChangedSubRef.current = false;
    }
    if (srcChanged) {
      prevSrcForSubRef.current = src;
      userChangedSubRef.current = false;
    }

    if (userChangedSubRef.current) return;

    const savedPref = getAnimeSubtitlePreference(animeId);
    if (!savedPref || savedPref === 'off') {
      if (selectedSubtitle !== 'off') {
        setSelectedSubtitle('off');
      }
      return;
    }

    const subTracks = (tracks || []).filter((t) => t.kind !== 'thumbnails');
    if (subTracks.length === 0) {
      return;
    }

    const savedLower = savedPref.toLowerCase();
    const savedBaseWord = savedLower.split(/[\s\-_([:]/)[0];
    const matched =
      subTracks.find((t) => t.label === savedPref) ||
      subTracks.find((t) => t.label.toLowerCase() === savedLower) ||
      (savedBaseWord
        ? subTracks.find((t) => t.label.toLowerCase().includes(savedBaseWord))
        : undefined) ||
      subTracks.find((t) => t.default) ||
      subTracks.find((t) => /english/i.test(t.label)) ||
      subTracks[0];

    if (matched && selectedSubtitle !== matched.label) {
      setSelectedSubtitle(matched.label);
    }
  }, [animeId, src, tracks, selectedSubtitle]);

  // Keep native video.textTracks strictly synced with selectedSubtitle (prevents browser auto-showing tracks when Off)
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const sync = () => applySubtitleSelection(selectedSubtitle);
    sync();

    const timerId = setTimeout(sync, 150);
    video.addEventListener('loadedmetadata', sync);
    video.textTracks?.addEventListener?.('addtrack', sync);

    return () => {
      clearTimeout(timerId);
      video.removeEventListener('loadedmetadata', sync);
      video.textTracks?.removeEventListener?.('addtrack', sync);
    };
  }, [selectedSubtitle, tracks, src, applySubtitleSelection]);

  const handleSelectSubtitle = useCallback(
    (label: string) => {
      userChangedSubRef.current = true;
      setSelectedSubtitle(label);
      saveAnimeSubtitlePreference(animeId, label);
      applySubtitleSelection(label);
      setShowSubtitlesMenu(false);
      setShowQualityMenu(false);
      setShowSpeedMenu(false);
      resetControlsTimer();
    },
    [animeId, applySubtitleSelection, resetControlsTimer]
  );

  const toggleFullscreen = useCallback(async () => {
    const container = containerRef.current;
    const video = videoRef.current;
    if (!container) return;

    const isNativeFs = !!(
      document.fullscreenElement ||
      (document as any).webkitFullscreenElement ||
      (document as any).mozFullScreenElement ||
      (document as any).msFullscreenElement ||
      (video as any)?.webkitDisplayingFullscreen
    );

    const isCurrentlyFs = isNativeFs || isCssFullscreen;

    try {
      if (!isCurrentlyFs) {
        let enteredNative = false;
        if (container.requestFullscreen) {
          try {
            await container.requestFullscreen();
            enteredNative = true;
          } catch (e) {
            console.warn('container.requestFullscreen failed:', e);
          }
        } else if ((container as any).webkitRequestFullscreen) {
          try {
            await (container as any).webkitRequestFullscreen();
            enteredNative = true;
          } catch (e) {
            console.warn('webkitRequestFullscreen failed:', e);
          }
        } else if ((container as any).mozRequestFullScreen) {
          try {
            await (container as any).mozRequestFullScreen();
            enteredNative = true;
          } catch (e) {
            console.warn('mozRequestFullScreen failed:', e);
          }
        } else if ((container as any).msRequestFullscreen) {
          try {
            await (container as any).msRequestFullscreen();
            enteredNative = true;
          } catch (e) {
            console.warn('msRequestFullscreen failed:', e);
          }
        }

        // On iOS Safari mobile, attempt webkitEnterFullscreen on video element if container FS unavailable
        if (!enteredNative && video && (video as any).webkitEnterFullscreen) {
          try {
            (video as any).webkitEnterFullscreen();
            enteredNative = true;
          } catch (e) {
            console.warn('webkitEnterFullscreen failed:', e);
          }
        }

        // Mobile fallback: if native Fullscreen API is rejected or unsupported (e.g. iframe permission), use viewport fallback
        if (!enteredNative && !isNativeFs) {
          setIsCssFullscreen(true);
          setIsFullscreen(true);
        }

        // On mobile devices, attempt to lock orientation to landscape
        if (window.screen?.orientation && 'lock' in window.screen.orientation) {
          try {
            await (window.screen.orientation as any).lock('landscape').catch(() => {});
          } catch {}
        }
      } else {
        if (isCssFullscreen) {
          setIsCssFullscreen(false);
          setIsFullscreen(false);
        }

        if (document.fullscreenElement || (document as any).webkitFullscreenElement) {
          if (document.exitFullscreen) {
            await document.exitFullscreen().catch(() => {});
          } else if ((document as any).webkitExitFullscreen) {
            await (document as any).webkitExitFullscreen().catch(() => {});
          } else if ((document as any).mozCancelFullScreen) {
            await (document as any).mozCancelFullScreen().catch(() => {});
          } else if ((document as any).msExitFullscreen) {
            await (document as any).msExitFullscreen().catch(() => {});
          }
        }

        if (video && (video as any).webkitDisplayingFullscreen && (video as any).webkitExitFullscreen) {
          try {
            (video as any).webkitExitFullscreen();
          } catch {}
        }

        if (window.screen?.orientation && 'unlock' in window.screen.orientation) {
          try {
            window.screen.orientation.unlock();
          } catch {}
        }
      }
    } catch (err) {
      console.warn('Fullscreen toggle failed:', err);
    }
  }, [isCssFullscreen]);

  const togglePip = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (video.requestPictureInPicture) {
        await video.requestPictureInPicture();
      }
    } catch {}
  };

  // Video Stage Click & Tap Gesture Handling
  const handleStageTap = useCallback((clientX: number, clientY: number, pointerType: string = 'mouse') => {
    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const relX = clientX - rect.left;
    const ratio = Math.max(0, Math.min(relX / rect.width, 1));

    // Zones: Left (< 45%), Right (> 55%), Center (45% to 55%)
    const zone: 'left' | 'right' | 'center' =
      ratio < 0.45 ? 'left' : ratio > 0.55 ? 'right' : 'center';

    const now = Date.now();
    const lastTap = lastTapRef.current;
    const currentVisibility = showControlsRef.current;
    const isMouse = pointerType === 'mouse';

    // Double-tap / double-click criteria:
    // 1. Previous tap occurred within 300ms
    // 2. On desktop mouse: double-click anywhere on the video toggles fullscreen
    //    On mobile touch: double-tap in zone (left = rewind, right = skip)
    const isDoubleTap =
      lastTap !== null &&
      now - lastTap.time < 300 &&
      (isMouse || lastTap.zone === zone || Math.hypot(clientX - lastTap.x, clientY - lastTap.y) < 80);

    if (isDoubleTap) {
      // 1. Cancel the pending single-tap action immediately!
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      const priorVisibility = lastTap.controlsWereVisible;
      lastTapRef.current = null;

      // 2. Execute double action:
      if (isMouse) {
        toggleFullscreen();
      } else {
        if (zone === 'left') {
          handleSkipSeconds(-10, true);
        } else if (zone === 'right') {
          handleSkipSeconds(10, true);
        } else {
          toggleFullscreen();
        }
      }

      // 3. Keep controls visible if they were visible before the gesture;
      // if they were hidden, keep them hidden
      if (priorVisibility) {
        setShowControls(true);
        restartHideTimerOnly();
      } else {
        setShowControls(false);
        if (hideControlsTimerRef.current) {
          clearTimeout(hideControlsTimerRef.current);
          hideControlsTimerRef.current = null;
        }
      }
    } else {
      // First tap / click: register tap details and delay single-tap action
      lastTapRef.current = {
        time: now,
        x: clientX,
        y: clientY,
        zone,
        controlsWereVisible: currentVisibility,
      };

      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
      }

      // Delay single action briefly (240ms) so double-tap / double-click can be detected first
      singleTapTimerRef.current = setTimeout(() => {
        singleTapTimerRef.current = null;
        lastTapRef.current = null;

        if (isMouse) {
          // Desktop mouse single-click anywhere on the video display toggles play/pause
          setShowSpeedMenu(false);
          setShowSubtitlesMenu(false);
          setShowQualityMenu(false);
          togglePlay();
        } else {
          // Mobile touch single-tap toggles playback controls between visible and hidden
          if (showControlsRef.current) {
            setShowControls(false);
            setShowSpeedMenu(false);
            setShowSubtitlesMenu(false);
            setShowQualityMenu(false);
            if (hideControlsTimerRef.current) {
              clearTimeout(hideControlsTimerRef.current);
              hideControlsTimerRef.current = null;
            }
          } else {
            setShowControls(true);
            restartHideTimerOnly();
          }
        }
      }, 240);
    }
  }, [handleSkipSeconds, toggleFullscreen, togglePlay, restartHideTimerOnly]);

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Only primary button (left mouse click or touch contact)
    if (e.button !== 0) return;

    lastPointerTypeRef.current = e.pointerType;
    pointerStateRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
      isCancelled: false,
      pointerType: e.pointerType,
    };
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerStateRef.current) return;
    // If finger/mouse moved more than 15px, this is a drag or page scroll, not a tap
    const dist = Math.hypot(
      e.clientX - pointerStateRef.current.startX,
      e.clientY - pointerStateRef.current.startY
    );
    if (dist > 15) {
      pointerStateRef.current.isCancelled = true;
    }
  };

  const handleOverlayPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerStateRef.current) return;
    const state = pointerStateRef.current;
    pointerStateRef.current = null;

    if (state.isCancelled) return;

    const durationMs = Date.now() - state.startTime;

    // On touch devices, ignore long-press holds (>= 350ms) to avoid accidental toggles/flicker
    if (state.pointerType !== 'mouse' && durationMs >= 350) {
      lastTapRef.current = null;
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      return;
    }

    lastPointerUpTimeRef.current = Date.now();
    handleStageTap(e.clientX, e.clientY, state.pointerType);
  };

  const handleOverlayPointerCancel = () => {
    pointerStateRef.current = null;
  };

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // Prevent synthetic clicks on mobile browsers from firing a duplicate action
    if (Date.now() - lastPointerUpTimeRef.current < 500) {
      return;
    }
    handleStageTap(e.clientX, e.clientY, 'mouse');
  };

  // Full-fidelity Seekbar Dragging with Pointer Events API
  // Supports mouse, touch, and stylus with continuous tracking across the window
  const handleSeekPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!seekbarRef.current || duration <= 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    setIsDraggingSeekbar(true);
    setShowControls(true);

    const rect = seekbarRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min((e.clientX - rect.left) / rect.width, 1));
    const targetTime = ratio * duration;
    setHoverPosition(ratio * 100);
    setHoverTime(targetTime);
    seek(targetTime);
  };

  const handleSeekPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!seekbarRef.current || duration <= 0) return;
    const rect = seekbarRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min((e.clientX - rect.left) / rect.width, 1));
    const targetTime = ratio * duration;
    setHoverPosition(ratio * 100);
    setHoverTime(targetTime);

    if (isDraggingSeekbar) {
      e.stopPropagation();
      seek(targetTime);
      resetControlsTimer();
    }
  };

  const handleSeekPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDraggingSeekbar) {
      e.stopPropagation();
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
      setIsDraggingSeekbar(false);
      setHoverTime(null);
      resetControlsTimer();
    }
  };

  // Full Keyboard Shortcuts (Space/K, Arrows 5s, J/L 10s, 0-9%, Home/End, Up/Down Vol, M Mute, C Subtitles, </> Speed, ,/. Frame step, F Fullscreen, T Theater, N/P Episode, I Miniplayer)
  useEffect(() => {
    const SPEED_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

    const handleKeyDown = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(targetEl.tagName) || targetEl.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const video = videoRef.current;

      // Speed down/up (< and >) and Frame step (, and . when paused)
      if (e.key === '<' || (e.shiftKey && e.code === 'Comma')) {
        e.preventDefault();
        const curIdx = SPEED_STEPS.findIndex((s) => Math.abs(s - playbackRate) < 0.01);
        const nextIdx = curIdx > 0 ? curIdx - 1 : Math.max(0, SPEED_STEPS.findIndex((s) => s >= playbackRate) - 1);
        const nextSpeed = SPEED_STEPS[Math.max(0, nextIdx)];
        handleSpeedSelect(nextSpeed);
        flashOsd(`Speed ${nextSpeed}x`);
        return;
      }

      if (e.key === '>' || (e.shiftKey && e.code === 'Period')) {
        e.preventDefault();
        const curIdx = SPEED_STEPS.findIndex((s) => Math.abs(s - playbackRate) < 0.01);
        const nextIdx = curIdx >= 0 ? Math.min(SPEED_STEPS.length - 1, curIdx + 1) : SPEED_STEPS.findIndex((s) => s > playbackRate);
        const nextSpeed = SPEED_STEPS[nextIdx >= 0 ? nextIdx : SPEED_STEPS.length - 1];
        handleSpeedSelect(nextSpeed);
        flashOsd(`Speed ${nextSpeed}x`);
        return;
      }

      if (e.key === ',' && !e.shiftKey) {
        if (video && video.paused) {
          e.preventDefault();
          const t = Math.max(0, video.currentTime - 1 / 24);
          seek(t);
          flashOsd('Frame -1');
        }
        return;
      }

      if (e.key === '.' && !e.shiftKey) {
        if (video && video.paused) {
          e.preventDefault();
          const t = Math.min(video.duration || duration || 1e9, video.currentTime + 1 / 24);
          seek(t);
          flashOsd('Frame +1');
        }
        return;
      }

      // Digits 0-9 -> jump to 0%-90%
      if (/^(Digit|Numpad)[0-9]$/.test(e.code)) {
        const digit = Number(e.code.replace(/^(Digit|Numpad)/, ''));
        if (!Number.isNaN(digit) && duration > 0) {
          e.preventDefault();
          const target = duration * (digit / 10);
          seek(target);
          flashOsd(`${digit * 10}%`);
        }
        return;
      }

      switch (e.code) {
        case 'Space':
        case 'KeyK':
          e.preventDefault();
          togglePlay();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          handleSkipSeconds(-5);
          flashOsd('-5s');
          break;
        case 'ArrowRight':
          e.preventDefault();
          handleSkipSeconds(5);
          flashOsd('+5s');
          break;
        case 'KeyJ':
          e.preventDefault();
          handleSkipSeconds(-10, true);
          break;
        case 'KeyL':
          e.preventDefault();
          handleSkipSeconds(10, true);
          break;
        case 'Home':
          e.preventDefault();
          seek(0);
          flashOsd('0:00');
          break;
        case 'End':
          if (duration > 0) {
            e.preventDefault();
            seek(Math.max(0, duration - 1));
            flashOsd('End');
          }
          break;
        case 'ArrowUp': {
          e.preventDefault();
          const vUp = Math.min(1, volume + 0.05);
          handleVolumeChange(vUp);
          flashOsd(`Volume ${Math.round(vUp * 100)}%`);
          break;
        }
        case 'ArrowDown': {
          e.preventDefault();
          const vDown = Math.max(0, volume - 0.05);
          handleVolumeChange(vDown);
          flashOsd(`Volume ${Math.round(vDown * 100)}%`);
          break;
        }
        case 'KeyM':
          e.preventDefault();
          toggleMute();
          flashOsd(isMuted ? 'Unmuted' : 'Muted');
          break;
        case 'KeyC': {
          const subTracks = (tracks || []).filter((t) => t.kind !== 'thumbnails');
          if (subTracks.length > 0) {
            e.preventDefault();
            if (selectedSubtitle !== 'off') {
              lastPreferredSubRef.current = selectedSubtitle;
              handleSelectSubtitle('off');
              flashOsd('Subtitles Off');
            } else {
              const candidate =
                (lastPreferredSubRef.current &&
                  subTracks.find((t) => t.label === lastPreferredSubRef.current)?.label) ||
                subTracks.find((t) => t.default)?.label ||
                subTracks.find((t) => /english/i.test(t.label))?.label ||
                subTracks[0].label;
              handleSelectSubtitle(candidate);
              flashOsd(`Subtitles: ${candidate}`);
            }
          }
          break;
        }
        case 'KeyF':
          e.preventDefault();
          toggleFullscreen();
          break;
        case 'KeyT':
          if (onToggleTheater) {
            e.preventDefault();
            onToggleTheater();
          }
          break;
        case 'KeyN':
          if (onNextEpisode) {
            e.preventDefault();
            onNextEpisode();
          }
          break;
        case 'KeyP':
          if (onPrevEpisode) {
            e.preventDefault();
            onPrevEpisode();
          }
          break;
        case 'KeyI':
          if (isPipAvailable) {
            e.preventDefault();
            togglePip();
          }
          break;
        case 'Escape':
          if (isCssFullscreen) {
            e.preventDefault();
            setIsCssFullscreen(false);
            setIsFullscreen(false);
            if (window.screen?.orientation && 'unlock' in window.screen.orientation) {
              try {
                window.screen.orientation.unlock();
              } catch {}
            }
          }
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    volume,
    isMuted,
    isPlaying,
    duration,
    playbackRate,
    tracks,
    selectedSubtitle,
    isPipAvailable,
    isCssFullscreen,
    togglePlay,
    handleSkipSeconds,
    toggleFullscreen,
    onToggleTheater,
    onNextEpisode,
    onPrevEpisode,
    handleSelectSubtitle,
    flashOsd,
  ]);

  // Calculate percentages for seekbar
  const playedPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  const bufferedPercent = duration > 0 ? (bufferedEnd / duration) * 100 : 0;

  // Manual Skip Intro / Outro availability
  const isWithinOp = useMemo(() => {
    if (!skipData?.op) return false;
    const { startTime, endTime } = skipData.op.interval;
    return currentTime >= startTime && currentTime < endTime;
  }, [skipData?.op, currentTime]);

  const isWithinEd = useMemo(() => {
    if (!skipData?.ed) return false;
    const { startTime, endTime } = skipData.ed.interval;
    return currentTime >= startTime && currentTime < endTime;
  }, [skipData?.ed, currentTime]);

  return (
    <div
      ref={containerRef}
      onMouseEnter={handleContainerMouseEnter}
      onMouseMove={handleContainerMouseMove}
      onMouseLeave={handleContainerMouseLeave}
      onContextMenu={(e) => {
        e.preventDefault();
      }}
      className={`overflow-hidden bg-black select-none group ${
        isFullscreen || isCssFullscreen
          ? 'fixed inset-0 z-[9999] w-screen h-screen rounded-none border-0'
          : 'relative w-full h-full max-w-full'
      }`}
      style={{
        touchAction: isDraggingSeekbar ? 'none' : 'manipulation',
        WebkitTouchCallout: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
      }}
    >
      {/* Video Element */}
      <video
        ref={videoRef}
        poster={poster}
        playsInline
        crossOrigin="anonymous"
        controlsList="nodownload noplaybackrate"
        disableRemotePlayback
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        className="w-full h-full object-contain pointer-events-none"
        style={{
          WebkitTouchCallout: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
      >
        {tracks?.filter(t => t.kind !== 'thumbnails').map((tr, idx) => (
          <track
            key={`track-${idx}-${tr.label}`}
            src={tr.file}
            kind={tr.kind || 'subtitles'}
            label={tr.label}
            srcLang={tr.label.toLowerCase().includes('english') ? 'en' : `sub-${idx}`}
          />
        ))}
      </video>

      {/* Invisible Anti-Download Barrier (prevents mobile browsers from hit-testing the <video> on long press) */}
      <div
        aria-hidden="true"
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        className="absolute inset-0 z-[9] select-none"
        style={{
          backgroundColor: 'rgba(0, 0, 0, 0.001)',
          touchAction: 'manipulation',
          WebkitTouchCallout: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
      />

      {/* Transparent Click/Tap Interaction Overlay (Handles single tap & double tap gestures) */}
      <div
        onPointerDown={handleOverlayPointerDown}
        onPointerMove={handleOverlayPointerMove}
        onPointerUp={handleOverlayPointerUp}
        onPointerCancel={handleOverlayPointerCancel}
        onClick={handleOverlayClick}
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        className="absolute inset-0 z-10 cursor-pointer"
        style={{
          backgroundColor: 'rgba(0, 0, 0, 0.001)',
          touchAction: 'manipulation',
          WebkitTouchCallout: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
        aria-label="Video playback area"
      />

      {/* Gesture 10-Second Seek Badges */}
      {seekFeedback && (
        <div
          className={`absolute top-1/2 -translate-y-1/2 z-20 pointer-events-none flex flex-col items-center justify-center animate-seek-badge ${
            seekFeedback.type === 'backward' ? 'left-6 sm:left-14' : 'right-6 sm:right-14'
          }`}
        >
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-black/80 border border-emerald-500/40 text-emerald-400 flex flex-col items-center justify-center backdrop-blur-md shadow-2xl">
            {seekFeedback.type === 'backward' ? (
              <RotateCcw className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2.5]" />
            ) : (
              <RotateCw className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2.5]" />
            )}
            <span className="text-[10px] sm:text-xs font-bold font-mono tracking-tight mt-0.5">
              {seekFeedback.type === 'backward' ? '-10s' : '+10s'}
            </span>
          </div>
        </div>
      )}

      {/* Shortcut Action OSD */}
      {osdMessage && (
        <div className="pointer-events-none absolute top-4 right-4 z-30 px-3 py-1.5 rounded-lg bg-black/85 border border-white/15 text-white font-mono text-xs font-bold shadow-xl backdrop-blur-md">
          {osdMessage}
        </div>
      )}

      {/* Skip Intro/Outro Toast Notification */}
      {skipNotification && (
        <div className="absolute top-4 left-4 z-30 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-500/95 text-black text-xs font-bold shadow-lg animate-bounce backdrop-blur-md pointer-events-none">
          <Sparkles className="w-3.5 h-3.5 fill-black" />
          <span>{skipNotification}</span>
        </div>
      )}

      {/* Manual Skip Button when within range */}
      {isWithinOp && !settings.autoSkipIntro && !settings.hideSkipButtons && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            skipData?.op && seek(skipData.op.interval.endTime);
          }}
          className="absolute bottom-20 right-4 z-30 px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs shadow-lg transition-transform active:scale-95 cursor-pointer flex items-center gap-1.5"
        >
          <span>Skip Intro</span>
          <RotateCw className="w-3.5 h-3.5" />
        </button>
      )}

      {isWithinEd && !settings.autoSkipOutro && !settings.hideSkipButtons && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            skipData?.ed && seek(skipData.ed.interval.endTime);
          }}
          className="absolute bottom-20 right-4 z-30 px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs shadow-lg transition-transform active:scale-95 cursor-pointer flex items-center gap-1.5"
        >
          <span>Skip Outro</span>
          <RotateCw className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Big Center Play Splash when Paused */}
      {!isPlaying && !errorMessage && showControls && (
        <div
          className="absolute inset-0 flex items-center justify-center pointer-events-none z-15 transition-opacity"
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              togglePlay();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            aria-label="Play video"
            className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-emerald-500 hover:bg-emerald-400 text-black flex items-center justify-center shadow-xl shadow-emerald-500/30 transition-transform hover:scale-110 active:scale-95 cursor-pointer pointer-events-auto"
          >
            <Play className="w-8 h-8 sm:w-10 sm:h-10 fill-black ml-1" />
          </button>
        </div>
      )}

      {/* Error Overlay */}
      {errorMessage && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/95 p-6 text-center">
          <AlertTriangle className="w-10 h-10 text-amber-400 mb-2" />
          <h4 className="text-white font-bold text-sm mb-1">Playback Error</h4>
          <p className="text-slate-400 text-xs max-w-sm mb-4">{errorMessage}</p>
        </div>
      )}

      {/* Popover Menus (Subtitles, Quality, Speed) - Anchored to root player bounds so mobile never overflows */}
      {showControls && showSubtitlesMenu && tracks && tracks.length > 0 && (
        <div
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className="absolute right-2 sm:right-4 bottom-12 sm:bottom-14 w-56 sm:w-72 max-w-[calc(100%-1rem)] max-h-[calc(100%-3.75rem)] sm:max-h-[min(20rem,calc(100%-4.5rem))] overflow-y-auto py-1.5 sm:py-2 rounded-xl sm:rounded-2xl bg-slate-900/95 border border-slate-700/80 shadow-2xl backdrop-blur-md z-40 text-xs sm:text-sm custom-scrollbar"
        >
          <div className="sticky top-0 bg-slate-900/95 backdrop-blur-md px-3 sm:px-3.5 py-1.5 sm:py-2 text-[11px] sm:text-xs uppercase tracking-wider font-bold text-slate-400 border-b border-slate-800">
            Subtitles
          </div>
          <button
            onClick={(e) => {
              e.stopPropagation();
              handleSelectSubtitle('off');
            }}
            className={`w-full px-3 sm:px-3.5 py-2 sm:py-2.5 flex items-center justify-between text-left hover:bg-slate-800 transition-colors cursor-pointer ${
              selectedSubtitle === 'off' ? 'text-emerald-400 font-bold' : 'text-slate-200'
            }`}
          >
            <span>Off</span>
            {selectedSubtitle === 'off' && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
          </button>
          {tracks.filter(t => t.kind !== 'thumbnails').map((tr, idx) => (
            <button
              key={`sub-opt-${idx}-${tr.label}`}
              onClick={(e) => {
                e.stopPropagation();
                handleSelectSubtitle(tr.label);
              }}
              className={`w-full px-3 sm:px-3.5 py-2 sm:py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-800 transition-colors cursor-pointer ${
                selectedSubtitle === tr.label ? 'text-emerald-400 font-bold' : 'text-slate-200'
              }`}
            >
              <span className="line-clamp-2 leading-snug">{tr.label}</span>
              {selectedSubtitle === tr.label && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
            </button>
          ))}
        </div>
      )}

      {showControls && showQualityMenu && qualityLevels.length > 0 && (
        <div
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className="absolute right-2 sm:right-4 bottom-12 sm:bottom-14 w-48 sm:w-56 max-w-[calc(100%-1rem)] max-h-[calc(100%-3.75rem)] sm:max-h-[min(18rem,calc(100%-4.5rem))] overflow-y-auto py-1.5 sm:py-2 rounded-xl sm:rounded-2xl bg-slate-900/95 border border-slate-700/80 shadow-2xl backdrop-blur-md z-40 text-xs sm:text-sm custom-scrollbar"
        >
          <div className="sticky top-0 bg-slate-900/95 backdrop-blur-md px-3 sm:px-3.5 py-1.5 sm:py-2 text-[11px] sm:text-xs uppercase tracking-wider font-bold text-slate-400 border-b border-slate-800">
            Video Quality
          </div>
          <button
            onClick={(e) => {
              e.stopPropagation();
              handleSelectQuality(-1);
            }}
            className={`w-full px-3 sm:px-3.5 py-2 sm:py-2.5 flex items-center justify-between text-left hover:bg-slate-800 transition-colors cursor-pointer ${
              selectedQuality === -1 ? 'text-emerald-400 font-bold' : 'text-slate-200'
            }`}
          >
            <span>
              Auto{activeAutoHeight ? ` (${activeAutoHeight}p)` : ''}
            </span>
            {selectedQuality === -1 && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
          </button>
          {qualityLevels.map((lvl) => (
            <button
              key={`qual-${lvl.index}-${lvl.label}`}
              onClick={(e) => {
                e.stopPropagation();
                handleSelectQuality(lvl.index);
              }}
              className={`w-full px-3 sm:px-3.5 py-2 sm:py-2.5 flex items-center justify-between text-left hover:bg-slate-800 transition-colors cursor-pointer ${
                selectedQuality === lvl.index ? 'text-emerald-400 font-bold' : 'text-slate-200'
              }`}
            >
              <span className="flex items-center gap-2">
                <span>{lvl.label}</span>
                {lvl.height >= 720 && (
                  <span className="text-[10px] font-mono font-bold text-emerald-400/90">HD</span>
                )}
              </span>
              {selectedQuality === lvl.index && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
            </button>
          ))}
        </div>
      )}

      {showControls && showSpeedMenu && (
        <div
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className="absolute right-2 sm:right-4 bottom-12 sm:bottom-14 w-28 max-w-[calc(100%-1rem)] max-h-[calc(100%-3.75rem)] overflow-y-auto py-1.5 rounded-xl bg-slate-900/95 border border-slate-700/80 shadow-2xl backdrop-blur-md z-40 text-xs custom-scrollbar"
        >
          <div className="sticky top-0 bg-slate-900/95 backdrop-blur-md px-2.5 py-1 text-[10px] uppercase font-bold text-slate-400 border-b border-slate-800">
            Speed
          </div>
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((spd) => (
            <button
              key={spd}
              onClick={(e) => {
                e.stopPropagation();
                handleSpeedSelect(spd);
              }}
              className={`w-full px-2.5 py-1.5 flex items-center justify-between text-left hover:bg-slate-800 transition-colors cursor-pointer ${
                playbackRate === spd ? 'text-emerald-400 font-bold' : 'text-slate-300'
              }`}
            >
              <span>{spd}x</span>
              {playbackRate === spd && <Check className="w-3.5 h-3.5 text-emerald-400" />}
            </button>
          ))}
        </div>
      )}

      {/* Custom Controls Bar - Strictly Contained Inside Player */}
      <div
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
        className={`player-controls-container absolute inset-x-0 bottom-0 z-20 px-2.5 sm:px-4 pb-2.5 sm:pb-3 pt-8 bg-gradient-to-t from-black/95 via-black/70 to-transparent transition-opacity duration-300 w-full max-w-full overflow-visible ${
          showControls ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Seekbar Container with Pointer Events Dragging */}
        <div
          ref={seekbarRef}
          onPointerDown={handleSeekPointerDown}
          onPointerMove={handleSeekPointerMove}
          onPointerUp={handleSeekPointerUp}
          onPointerCancel={handleSeekPointerUp}
          onMouseLeave={() => !isDraggingSeekbar && setHoverTime(null)}
          className="relative w-full h-6 group/seek flex items-center cursor-pointer select-none mb-1 sm:mb-2"
          style={{ touchAction: 'none' }}
        >
          {/* Base Background Track */}
          <div className="relative w-full h-1.5 sm:h-1.5 bg-slate-700/60 rounded-full overflow-hidden transition-all group-hover/seek:h-2.5">
            {/* Buffered Track */}
            <div
              className="absolute top-0 bottom-0 left-0 bg-slate-500/40 rounded-full transition-all"
              style={{ width: `${Math.min(Math.max(bufferedPercent, 0), 100)}%` }}
            />
            {/* Played Progress Track */}
            <div
              className="absolute top-0 bottom-0 left-0 bg-emerald-500 rounded-full"
              style={{ width: `${Math.min(Math.max(playedPercent, 0), 100)}%` }}
            />
          </div>

          {/* Intro Chapter Marker */}
          {skipData?.op && duration > 0 && (
            <div
              className="absolute top-1/2 -translate-y-1/2 h-1.5 bg-amber-400/90 rounded-sm pointer-events-none group-hover/seek:h-2.5 transition-all"
              style={{
                left: `${(skipData.op.interval.startTime / duration) * 100}%`,
                width: `${Math.max(
                  0.5,
                  ((skipData.op.interval.endTime - skipData.op.interval.startTime) / duration) * 100
                )}%`,
              }}
              title="Opening Intro"
            />
          )}

          {/* Outro Chapter Marker */}
          {skipData?.ed && duration > 0 && (
            <div
              className="absolute top-1/2 -translate-y-1/2 h-1.5 bg-indigo-400/90 rounded-sm pointer-events-none group-hover/seek:h-2.5 transition-all"
              style={{
                left: `${(skipData.ed.interval.startTime / duration) * 100}%`,
                width: `${Math.max(
                  0.5,
                  ((skipData.ed.interval.endTime - skipData.ed.interval.startTime) / duration) * 100
                )}%`,
              }}
              title="Ending Outro"
            />
          )}

          {/* Scrubber Thumb */}
          <div
            className={`absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 sm:w-4 sm:h-4 bg-emerald-400 rounded-full shadow-lg border-2 border-white transition-transform pointer-events-none ${
              isDraggingSeekbar ? 'scale-125' : 'scale-90 sm:scale-0 sm:group-hover/seek:scale-100'
            }`}
            style={{
              left: `calc(${Math.min(Math.max(playedPercent, 0), 100)}% - 7px)`,
            }}
          />

          {/* Hover / Scrub Tooltip */}
          {hoverTime !== null && (
            <div
              className="absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded bg-black/95 text-white text-[10px] font-mono pointer-events-none border border-slate-700 shadow-xl"
              style={{ left: `${Math.min(Math.max(hoverPosition, 5), 95)}%` }}
            >
              {formatTime(hoverTime)}
            </div>
          )}
        </div>

        {/* Buttons and Info Row */}
        <div className="flex items-center justify-between text-white text-xs w-full min-w-0 gap-1 sm:gap-2">
          {/* Left Controls: Play/Pause, Skip 10s, Volume, Time */}
          <div className="flex items-center gap-1 sm:gap-2 min-w-0 shrink">
            <button
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
              className="p-1.5 sm:p-2 rounded-lg hover:bg-white/10 text-white hover:text-emerald-400 transition-colors cursor-pointer shrink-0"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
            </button>

            <button
              onClick={(e) => {
                e.stopPropagation();
                handleSkipSeconds(-10);
              }}
              className="p-1.5 sm:p-2 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0"
              title="Rewind 10 seconds"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={(e) => {
                e.stopPropagation();
                handleSkipSeconds(10);
              }}
              className="p-1.5 sm:p-2 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0"
              title="Forward 10 seconds"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>

            {/* Volume Control */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  toggleMute();
                }}
                className="p-1.5 sm:p-2 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0"
                aria-label={isMuted ? 'Unmute' : 'Mute'}
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-red-400" />
                ) : volume < 0.5 ? (
                  <Volume1 className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>

              {/* Slider hidden on small mobile portrait screens to guarantee right controls fit inside container */}
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={isMuted ? 0 : volume}
                onChange={(e) => {
                  e.stopPropagation();
                  handleVolumeChange(parseFloat(e.target.value));
                }}
                className="hidden md:block w-14 lg:w-20 h-1 bg-slate-700 accent-emerald-400 rounded-lg cursor-pointer"
                aria-label="Volume slider"
              />
            </div>

            {/* Time Display */}
            <div className="text-[10px] sm:text-xs font-mono text-slate-300 tabular-nums shrink truncate ml-0.5">
              <span className="text-white font-semibold">{formatTime(currentTime)}</span>
              <span className="text-slate-500 mx-0.5 sm:mx-1">/</span>
              <span className="text-slate-400">{formatTime(duration)}</span>
            </div>
          </div>

          {/* Right Controls: Subtitles, Quality, Speed, PiP, Fullscreen */}
          <div className="flex items-center gap-0.5 sm:gap-1.5 shrink-0 ml-auto">
            {/* Subtitles Menu Trigger */}
            {tracks && tracks.length > 0 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setShowSubtitlesMenu(!showSubtitlesMenu);
                  setShowSpeedMenu(false);
                  setShowQualityMenu(false);
                }}
                className={`p-1.5 sm:p-2 rounded-lg hover:bg-white/10 transition-colors cursor-pointer ${
                  selectedSubtitle !== 'off' ? 'text-emerald-400 font-bold' : 'text-slate-300 hover:text-white'
                }`}
                title="Subtitles / Captions (CC)"
              >
                <Subtitles className="w-4 h-4" />
              </button>
            )}

            {/* Video Quality Selector Trigger */}
            {qualityLevels.length > 0 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setShowQualityMenu(!showQualityMenu);
                  setShowSpeedMenu(false);
                  setShowSubtitlesMenu(false);
                }}
                className={`flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded-lg hover:bg-white/10 font-mono text-[11px] sm:text-xs font-medium transition-colors cursor-pointer ${
                  selectedQuality !== -1 ? 'text-emerald-400 font-bold' : 'text-slate-300 hover:text-white'
                }`}
                title="Video Quality"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {selectedQuality === -1 ? (
                    <>
                      Auto
                      {activeAutoHeight && <span className="hidden sm:inline"> ({activeAutoHeight}p)</span>}
                    </>
                  ) : (
                    qualityLevels.find((q) => q.index === selectedQuality)?.label || 'HD'
                  )}
                </span>
              </button>
            )}

            {/* Playback Speed Menu Trigger */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                setShowSpeedMenu(!showSpeedMenu);
                setShowSubtitlesMenu(false);
                setShowQualityMenu(false);
              }}
              className="px-1.5 sm:px-2 py-1 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white font-mono text-[11px] sm:text-xs font-medium transition-colors cursor-pointer"
              title="Playback Speed"
            >
              {playbackRate}x
            </button>

            {/* Picture in Picture */}
            {isPipAvailable && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  togglePip();
                }}
                className="p-1.5 sm:p-2 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer"
                title="Picture-in-Picture"
              >
                <PictureInPicture className="w-4 h-4" />
              </button>
            )}

            {/* Fullscreen Toggle - Always visible and contained */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                toggleFullscreen();
              }}
              className="p-1.5 sm:p-2 rounded-lg hover:bg-white/10 text-slate-300 hover:text-emerald-400 transition-colors cursor-pointer shrink-0"
              title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
            >
              {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
