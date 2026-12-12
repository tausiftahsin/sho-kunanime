import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ExternalLink, RefreshCw } from 'lucide-react';
import { AniSkipResult, PlayerControllerHandle, PlayerSettings } from '../types/anime';

interface ReAnimePlayerProps {
  embedUrl: string;
  title: string;
  lang: 'sub' | 'dub';
  initialTime?: number;
  settings: PlayerSettings;
  skipData?: {
    op?: AniSkipResult;
    ed?: AniSkipResult;
    checked: boolean;
    loading: boolean;
  };
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onEnded?: () => void;
  onNextEpisode?: () => void;
  onPrevEpisode?: () => void;
  onToggleTheater?: () => void;
  onSwitchToCustom?: () => void;
  onFallbackSwitchServer?: () => void;
  controllerRef?: React.MutableRefObject<PlayerControllerHandle | null>;
}

export const ReAnimePlayer: React.FC<ReAnimePlayerProps> = ({
  embedUrl,
  title,
  lang,
  initialTime = 0,
  settings,
  skipData,
  onTimeUpdate,
  onEnded,
  onNextEpisode,
  onPrevEpisode,
  onToggleTheater,
  onSwitchToCustom,
  onFallbackSwitchServer,
  controllerRef,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retrySeed, setRetrySeed] = useState(0);

  const onTimeUpdateRef = useRef(onTimeUpdate);
  const onEndedRef = useRef(onEnded);
  const onNextEpisodeRef = useRef(onNextEpisode);
  const onPrevEpisodeRef = useRef(onPrevEpisode);
  const onToggleTheaterRef = useRef(onToggleTheater);
  const settingsRef = useRef(settings);
  const skipDataRef = useRef(skipData);
  const initialTimeRef = useRef(initialTime);
  const initialAutoPlayRef = useRef(settings.autoPlay ?? true);
  const initialAutoSkipIntroRef = useRef(settings.autoSkipIntro);
  const initialAutoSkipOutroRef = useRef(settings.autoSkipOutro);

  const currentTimeRef = useRef(0);
  const durationRef = useRef(0);
  const playerStatusRef = useRef<string>('');
  const endedFiredRef = useRef(false);
  const hasSkippedOpRef = useRef(false);
  const hasSkippedEdRef = useRef(false);

  useEffect(() => {
    onTimeUpdateRef.current = onTimeUpdate;
  }, [onTimeUpdate]);

  useEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);

  useEffect(() => {
    onNextEpisodeRef.current = onNextEpisode;
  }, [onNextEpisode]);

  useEffect(() => {
    onPrevEpisodeRef.current = onPrevEpisode;
  }, [onPrevEpisode]);

  useEffect(() => {
    onToggleTheaterRef.current = onToggleTheater;
  }, [onToggleTheater]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    skipDataRef.current = skipData;
  }, [skipData]);

  // Build clean, direct FlixCloud embed URL with no blocking local proxy
  const directFlixUrl = useMemo(() => {
    if (!embedUrl) return '';
    try {
      const u = new URL(embedUrl);
      const autoPlayVal = initialAutoPlayRef.current;
      u.searchParams.set('type', lang);
      u.searchParams.set('autoPlay', autoPlayVal ? 'true' : 'false');
      u.searchParams.set('autoplay', autoPlayVal ? 'true' : 'false');
      u.searchParams.set('skI', initialAutoSkipIntroRef.current ? 'true' : 'false');
      u.searchParams.set('skO', initialAutoSkipOutroRef.current ? 'true' : 'false');
      if (initialTimeRef.current > 5) {
        u.searchParams.set('start_at', String(Math.floor(initialTimeRef.current)));
      }
      return u.toString();
    } catch {
      return embedUrl;
    }
  }, [embedUrl, lang]);

  useEffect(() => {
    setLoading(true);
    setLoadError(null);
    currentTimeRef.current = 0;
    durationRef.current = 0;
    playerStatusRef.current = '';
    endedFiredRef.current = false;
    hasSkippedOpRef.current = false;
    hasSkippedEdRef.current = false;
  }, [directFlixUrl, retrySeed]);

  const postToFlix = useCallback((payload: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(payload, 'https://flixcloud.cc');
    } catch {
      // Ignore cross-origin postMessage errors
    }
  }, []);

  const seekTo = useCallback(
    (timeSeconds: number) => {
      const clamped = Math.max(0, timeSeconds);
      currentTimeRef.current = clamped;
      postToFlix({ command: 'seek', value: clamped });
    },
    [postToFlix]
  );

  const skipIntro = useCallback(() => {
    const op = skipDataRef.current?.op;
    if (op) {
      hasSkippedOpRef.current = true;
      seekTo(op.interval.endTime);
    } else {
      seekTo((currentTimeRef.current || 0) + 85);
    }
  }, [seekTo]);

  const skipOutro = useCallback(() => {
    const ed = skipDataRef.current?.ed;
    const dur = durationRef.current || 0;
    if (ed) {
      hasSkippedEdRef.current = true;
      const target = dur > 5 ? Math.min(ed.interval.endTime, Math.max(0, dur - 1)) : ed.interval.endTime;
      seekTo(target);
    } else if (dur > 10) {
      seekTo(Math.max(0, dur - 2));
    } else {
      seekTo((currentTimeRef.current || 0) + 85);
    }
  }, [seekTo]);

  useEffect(() => {
    if (!controllerRef) return;
    controllerRef.current = { seekTo, skipIntro, skipOutro };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, seekTo, skipIntro, skipOutro]);

  const syncPreferencesToFlix = useCallback(() => {
    const s = settingsRef.current;
    postToFlix({
      command: 'updatePreferences',
      value: {
        skipIntro: Boolean(s.autoSkipIntro),
        skipOutro: Boolean(s.autoSkipOutro),
        autoPlay: s.autoPlay ?? true,
      },
    });
  }, [postToFlix]);

  // Live preference sync whenever toolbar toggles change
  useEffect(() => {
    syncPreferencesToFlix();
  }, [settings.autoSkipIntro, settings.autoSkipOutro, settings.autoPlay, syncPreferencesToFlix]);

  // Play / pause sync on explicit AutoPlay toggle change
  const prevAutoPlayRef = useRef<boolean | null>(null);
  useEffect(() => {
    const playOn = settings.autoPlay ?? true;
    if (prevAutoPlayRef.current !== null && prevAutoPlayRef.current !== playOn) {
      postToFlix({ command: playOn ? 'play' : 'pause' });
    }
    prevAutoPlayRef.current = playOn;
  }, [settings.autoPlay, postToFlix]);

  // Listen to native FlixCloud postMessage events & poll playback time cleanly
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://flixcloud.cc') return;
      const d = event.data;
      if (!d || typeof d !== 'object') return;

      if (typeof d.playerStatus === 'string') {
        playerStatusRef.current = d.playerStatus;
        if (d.playerStatus === 'Ended' && !endedFiredRef.current) {
          endedFiredRef.current = true;
          onEndedRef.current?.();
        }
      }

      if (typeof d.currentTime === 'number') {
        const t = d.currentTime;
        const dur = typeof d.duration === 'number' ? d.duration : durationRef.current || 0;
        currentTimeRef.current = t;
        if (dur > 0) durationRef.current = dur;

        if (t > 0) {
          onTimeUpdateRef.current?.(t, dur);
        }

        // AniSkip fallback if FlixCloud doesn't have built-in chapter markers for this episode
        const op = skipDataRef.current?.op;
        if (op) {
          if (t < op.interval.startTime) {
            hasSkippedOpRef.current = false;
          } else if (
            settingsRef.current.autoSkipIntro &&
            !hasSkippedOpRef.current &&
            t >= op.interval.startTime &&
            t < op.interval.endTime - 0.5
          ) {
            hasSkippedOpRef.current = true;
            seekTo(op.interval.endTime);
            return;
          }
        }

        const ed = skipDataRef.current?.ed;
        if (ed) {
          if (t < ed.interval.startTime) {
            hasSkippedEdRef.current = false;
          } else if (
            settingsRef.current.autoSkipOutro &&
            !hasSkippedEdRef.current &&
            t >= ed.interval.startTime &&
            t < ed.interval.endTime - 0.5
          ) {
            hasSkippedEdRef.current = true;
            const target = dur > 5 ? Math.min(ed.interval.endTime, Math.max(0, dur - 1)) : ed.interval.endTime;
            seekTo(target);
          }
        }

        if (dur > 30 && dur - t <= 0.75 && !endedFiredRef.current) {
          endedFiredRef.current = true;
          onEndedRef.current?.();
        }
      }
    };

    window.addEventListener('message', handleMessage);
    const pollTimer = window.setInterval(() => {
      postToFlix({ command: 'getTime' });
      postToFlix({ command: 'getStatus' });
    }, 2000);

    return () => {
      window.removeEventListener('message', handleMessage);
      window.clearInterval(pollTimer);
    };
  }, [postToFlix, seekTo]);

  // Parent-window Keyboard Shortcuts forwarding to FlixCloud player (matches ReAnime desktop shortcut controls)
  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;

      const k = e.key.toLowerCase();
      if (k === 'k' || e.code === 'Space') {
        e.preventDefault();
        const isPaused = /pause|idle/i.test(playerStatusRef.current);
        postToFlix({ command: isPaused ? 'play' : 'pause' });
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekTo((currentTimeRef.current || 0) - 5);
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekTo((currentTimeRef.current || 0) + 5);
        return;
      }
      if (k === 'j') {
        e.preventDefault();
        seekTo((currentTimeRef.current || 0) - 10);
        return;
      }
      if (k === 'l') {
        e.preventDefault();
        seekTo((currentTimeRef.current || 0) + 10);
        return;
      }
      if (/^[0-9]$/.test(e.key) && durationRef.current > 0) {
        e.preventDefault();
        seekTo((Number(e.key) / 10) * durationRef.current);
        return;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        postToFlix({ command: 'shortcut', value: 'seekStart' });
        seekTo(0);
        return;
      }
      if (e.key === 'End') {
        e.preventDefault();
        postToFlix({ command: 'shortcut', value: 'seekEnd' });
        if (durationRef.current > 1) seekTo(durationRef.current - 1);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        postToFlix({ command: 'shortcut', value: 'volumeUp' });
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        postToFlix({ command: 'shortcut', value: 'volumeDown' });
        return;
      }
      if (k === 'm') {
        e.preventDefault();
        postToFlix({ command: 'shortcut', value: 'mute' });
        return;
      }
      if (k === 'c') {
        e.preventDefault();
        postToFlix({ command: 'shortcut', value: 'captions' });
        return;
      }
      if (e.key === '<') {
        e.preventDefault();
        postToFlix({ command: 'shortcut', value: 'speedDown' });
        return;
      }
      if (e.key === '>') {
        e.preventDefault();
        postToFlix({ command: 'shortcut', value: 'speedUp' });
        return;
      }
      if (e.key === ',') {
        e.preventDefault();
        postToFlix({ command: 'shortcut', value: 'framePrev' });
        return;
      }
      if (e.key === '.') {
        e.preventDefault();
        postToFlix({ command: 'shortcut', value: 'frameNext' });
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        postToFlix({ command: 'shortcut', value: 'pip' });
        return;
      }
      if (k === 't') {
        e.preventDefault();
        onToggleTheaterRef.current?.();
        return;
      }
      if (k === 'f') {
        e.preventDefault();
        const el = containerRef.current;
        if (el) {
          if (document.fullscreenElement) {
            document.exitFullscreen?.().catch(() => {});
          } else {
            el.requestFullscreen?.().catch(() => {});
          }
        }
        return;
      }
      if (k === 'n') {
        e.preventDefault();
        onNextEpisodeRef.current?.();
        return;
      }
      if (k === 'p') {
        e.preventDefault();
        onPrevEpisodeRef.current?.();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [postToFlix, seekTo]);

  if (!directFlixUrl) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-zinc-400 bg-black">
        <AlertTriangle className="w-10 h-10 text-amber-400 mb-2" />
        <p className="text-sm font-semibold text-white">Server-2 Embed Unavailable</p>
        <p className="text-xs mt-1 max-w-md mb-4 text-zinc-400">
          No valid Server-2 embed link was returned for this episode.
        </p>
        {onFallbackSwitchServer && (
          <button
            type="button"
            onClick={onFallbackSwitchServer}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl cursor-pointer"
          >
            Switch to Server-1
          </button>
        )}
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-5 sm:p-6 text-center text-zinc-400 bg-black">
        <AlertTriangle className="w-9 h-9 text-amber-400 mb-2 shrink-0" />
        <p className="text-sm font-semibold text-white">Server-2 Official Player Error</p>
        <p className="text-xs mt-1 max-w-md mb-4 text-zinc-400 leading-relaxed">{loadError}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              setLoadError(null);
              setLoading(true);
              setRetrySeed((s) => s + 1);
            }}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl cursor-pointer flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Server-2</span>
          </button>
          {onSwitchToCustom && (
            <button
              type="button"
              onClick={onSwitchToCustom}
              className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-emerald-400 font-semibold text-xs rounded-xl cursor-pointer border border-zinc-800"
            >
              Play Server-2 (C)
            </button>
          )}
          <a
            href={directFlixUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white font-semibold text-xs rounded-xl inline-flex items-center gap-1.5 border border-zinc-800"
          >
            <span>Open Player Tab</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative w-full h-full bg-black overflow-hidden">
      <iframe
        ref={iframeRef}
        key={`reanime-direct-${directFlixUrl}-${retrySeed}`}
        src={directFlixUrl}
        title={title}
        allow="autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-write; screen-wake-lock"
        allowFullScreen
        referrerPolicy="no-referrer-when-downgrade"
        onLoad={() => {
          setLoading(false);
          syncPreferencesToFlix();
          window.setTimeout(syncPreferencesToFlix, 800);
        }}
        onError={() => {
          setLoading(false);
          setLoadError('Unable to load the Server-2 official embed frame.');
        }}
        className="w-full h-full border-0 block"
      />

      {loading && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/75 text-zinc-300">
          <div className="w-9 h-9 border-3 border-emerald-500/20 border-t-emerald-400 rounded-full animate-spin mb-2.5" />
          <p className="text-xs font-semibold text-white">Loading Official Server-2 Player...</p>
        </div>
      )}
    </div>
  );
};
