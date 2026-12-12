import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ExternalLink, RefreshCw } from 'lucide-react';
import { AniSkipResult, PlayerControllerHandle, PlayerSettings } from '../types/anime';

declare global {
  interface Window {
    AniPM?: {
      Player: new (
        target: string | HTMLElement,
        options?: {
          anime?: number | string;
          episode?: number;
          lang?: 'sub' | 'dub';
          color?: string;
          autoplay?: boolean;
          poster?: boolean;
          autoNext?: boolean;
          autoSkip?: boolean;
          episodes?: boolean;
          width?: string;
          height?: string;
          start?: number;
          params?: Record<string, string | number>;
        }
      ) => {
        play?: () => void;
        pause?: () => void;
        seek: (time: number) => void;
        setLanguage: (lang: 'sub' | 'dub') => void;
        setEpisode: (ep: number) => void;
        setAutoNext: (on: boolean) => void;
        setAutoSkip: (on: boolean) => void;
        on: (event: string, cb: (data?: any) => void) => void;
        off: (event: string, cb?: (data?: any) => void) => void;
        destroy: () => void;
        iframe: HTMLIFrameElement;
      };
    };
  }
}

let aniPmSdkLoadPromise: Promise<NonNullable<Window['AniPM']>> | null = null;

function loadAniPmSdk(): Promise<NonNullable<Window['AniPM']>> {
  if (typeof window !== 'undefined' && window.AniPM?.Player) {
    return Promise.resolve(window.AniPM);
  }
  if (aniPmSdkLoadPromise) {
    return aniPmSdkLoadPromise;
  }

  aniPmSdkLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-anipm-sdk="v1"]');
    if (existing) {
      const waitCheck = () => {
        if (window.AniPM?.Player) {
          resolve(window.AniPM);
        } else {
          aniPmSdkLoadPromise = null;
          reject(new Error('ani.pm Player SDK failed to initialize'));
        }
      };
      if ((existing as any).__loaded) {
        waitCheck();
      } else {
        existing.addEventListener('load', waitCheck, { once: true });
        existing.addEventListener(
          'error',
          () => {
            aniPmSdkLoadPromise = null;
            reject(new Error('Failed to load ani.pm Player SDK'));
          },
          { once: true }
        );
      }
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://ani.pm/embed/sdk/v1.js';
    script.async = true;
    script.dataset.anipmSdk = 'v1';
    script.onload = () => {
      (script as any).__loaded = true;
      if (window.AniPM?.Player) {
        resolve(window.AniPM);
      } else {
        aniPmSdkLoadPromise = null;
        reject(new Error('ani.pm SDK loaded without window.AniPM'));
      }
    };
    script.onerror = () => {
      aniPmSdkLoadPromise = null;
      reject(new Error('Failed to load https://ani.pm/embed/sdk/v1.js'));
    };
    document.head.appendChild(script);
  });

  return aniPmSdkLoadPromise;
}

function detectSandboxedAncestor(): boolean {
  try {
    if (window.self === window.top) return false;
    const f = window.frameElement as HTMLIFrameElement | null;
    if (f && f.hasAttribute('sandbox')) {
      return true;
    }
  } catch {
    // Cross-origin ancestor frame: check browser origin / ancestorOrigins or UA constraints
  }
  try {
    if (location.origin === 'null') return true;
  } catch {
    return true;
  }
  return false;
}

interface AniPmPlayerProps {
  anilistId?: number;
  malId?: number | string;
  episodeNumber: number;
  lang: 'sub' | 'dub';
  title: string;
  initialTime?: number;
  settings: PlayerSettings;
  skipData?: {
    op?: AniSkipResult;
    ed?: AniSkipResult;
    checked: boolean;
    loading: boolean;
  };
  directEmbedUrl?: string;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onEnded?: () => void;
  onLanguageChange?: (lang: 'sub' | 'dub') => void;
  onFallbackSwitchServer?: () => void;
  controllerRef?: React.MutableRefObject<PlayerControllerHandle | null>;
}

export const AniPmPlayer: React.FC<AniPmPlayerProps> = ({
  anilistId,
  malId,
  episodeNumber,
  lang,
  title,
  initialTime = 0,
  settings,
  skipData,
  directEmbedUrl,
  onTimeUpdate,
  onEnded,
  onLanguageChange,
  onFallbackSwitchServer,
  controllerRef,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const directIframeRef = useRef<HTMLIFrameElement | null>(null);
  const playerRef = useRef<InstanceType<NonNullable<Window['AniPM']>['Player']> | null>(null);

  const [booting, setBooting] = useState(true);
  const [sdkError, setSdkError] = useState<string | null>(null);
  const [useDirectIframe, setUseDirectIframe] = useState(false);
  const [retrySeed, setRetrySeed] = useState(0);
  const [isSandboxedAncestor, setIsSandboxedAncestor] = useState(false);

  const onTimeUpdateRef = useRef(onTimeUpdate);
  const onEndedRef = useRef(onEnded);
  const onLanguageChangeRef = useRef(onLanguageChange);
  const initialTimeRef = useRef(initialTime);
  const initialAutoPlayRef = useRef(settings.autoPlay ?? true);
  const initialAutoNextRef = useRef(settings.autoNext);
  const initialAutoSkipRef = useRef(settings.autoSkipIntro);
  const settingsRef = useRef(settings);
  const skipDataRef = useRef(skipData);
  const currentTimeRef = useRef(0);
  const durationRef = useRef(0);
  const hasSkippedOpRef = useRef(false);
  const hasSkippedEdRef = useRef(false);
  const endedFiredRef = useRef(false);

  useEffect(() => {
    onTimeUpdateRef.current = onTimeUpdate;
  }, [onTimeUpdate]);

  useEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);

  useEffect(() => {
    onLanguageChangeRef.current = onLanguageChange;
  }, [onLanguageChange]);

  useEffect(() => {
    initialTimeRef.current = initialTime;
  }, [initialTime]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    skipDataRef.current = skipData;
  }, [skipData]);

  useEffect(() => {
    setIsSandboxedAncestor(detectSandboxedAncestor());
  }, []);

  const idInfo = useMemo(() => {
    if (anilistId && Number(anilistId) > 0) {
      return { type: 'ani' as const, id: Number(anilistId) };
    }
    if (malId && Number(malId) > 0) {
      return { type: 'mal' as const, id: Number(malId) };
    }
    return null;
  }, [anilistId, malId]);

  const fallbackDirectUrl = useMemo(() => {
    let base = directEmbedUrl || '';
    if (!base && idInfo) {
      base = `https://ani.pm/embed/${idInfo.type}/${idInfo.id}/${episodeNumber}/${lang}`;
    }
    if (!base) return '';
    try {
      const u = new URL(base);
      const autoPlayVal = initialAutoPlayRef.current;
      u.searchParams.set('color', '10b981');
      u.searchParams.set('autoplay', autoPlayVal ? '1' : '0');
      u.searchParams.set('poster', autoPlayVal ? '0' : '1');
      u.searchParams.set('autonext', initialAutoNextRef.current ? '1' : '0');
      u.searchParams.set('autoskip', initialAutoSkipRef.current ? '1' : '0');
      u.searchParams.set('episodes', '0');
      if (initialTimeRef.current > 5) {
        u.searchParams.set('start', String(Math.floor(initialTimeRef.current)));
      }
      return u.toString();
    } catch {
      return base;
    }
  }, [directEmbedUrl, idInfo, episodeNumber, lang]);

  const seekTo = useCallback((timeSeconds: number) => {
    const clamped = Math.max(0, timeSeconds);
    currentTimeRef.current = clamped;
    if (playerRef.current) {
      try {
        playerRef.current.seek(clamped);
        return;
      } catch {
        // Fallback to postMessage below
      }
    }
    const win = directIframeRef.current?.contentWindow;
    if (win) {
      try {
        win.postMessage({ ns: 'anipm.player', v: 1, cmd: 'seek', args: { time: clamped } }, 'https://ani.pm');
      } catch {
        // Ignore cross-frame error
      }
    }
  }, []);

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

  const handleProgressAndSkip = useCallback(
    (t: number, dur: number) => {
      currentTimeRef.current = t;
      if (dur > 0) durationRef.current = dur;

      if (t > 0) {
        onTimeUpdateRef.current?.(t, dur);
      }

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
    },
    [seekTo]
  );

  // Initialize official ani.pm Embed SDK Player
  useEffect(() => {
    if (!idInfo || !containerRef.current || useDirectIframe) {
      return;
    }

    let cancelled = false;
    setBooting(true);
    setSdkError(null);
    currentTimeRef.current = 0;
    durationRef.current = 0;
    hasSkippedOpRef.current = false;
    hasSkippedEdRef.current = false;
    endedFiredRef.current = false;

    const mountSdk = async () => {
      try {
        const sdk = await loadAniPmSdk();
        if (cancelled || !containerRef.current) return;

        containerRef.current.innerHTML = '';

        const autoPlayOn = settingsRef.current.autoPlay ?? true;
        const player = new sdk.Player(containerRef.current, {
          anime: idInfo.type === 'mal' ? `mal-${idInfo.id}` : idInfo.id,
          episode: episodeNumber,
          lang,
          color: '10b981',
          autoplay: autoPlayOn,
          poster: !autoPlayOn,
          autoNext: settingsRef.current.autoNext,
          autoSkip: settingsRef.current.autoSkipIntro,
          episodes: false,
          width: '100%',
          height: '100%',
          start: initialTimeRef.current > 5 ? Math.floor(initialTimeRef.current) : undefined,
        });

        if (player.iframe) {
          player.iframe.title = title;
          player.iframe.style.width = '100%';
          player.iframe.style.height = '100%';
          player.iframe.style.border = '0';
          player.iframe.style.display = 'block';
          player.iframe.allow =
            'autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-write; screen-wake-lock';
        }

        playerRef.current = player;

        player.on('loaded', () => {
          if (cancelled) return;
          setBooting(false);
          setSdkError(null);
        });

        player.on('ready', () => {
          if (cancelled) return;
          setBooting(false);
        });

        player.on('timeupdate', (d: any) => {
          if (cancelled) return;
          const t = typeof d?.currentTime === 'number' ? d.currentTime : 0;
          const dur = typeof d?.duration === 'number' ? d.duration : durationRef.current || 0;
          handleProgressAndSkip(t, dur);
        });

        player.on('ended', () => {
          if (cancelled || endedFiredRef.current) return;
          endedFiredRef.current = true;
          onEndedRef.current?.();
        });

        player.on('languagechange', (d: any) => {
          if (cancelled) return;
          if (d?.lang === 'sub' || d?.lang === 'dub') {
            onLanguageChangeRef.current?.(d.lang);
          }
        });

        player.on('error', (d: any) => {
          if (cancelled) return;
          setBooting(false);
          const msg = d?.message ? String(d.message) : 'Server-3 embed returned a playback error.';
          setSdkError(msg);
        });

        const safetyTimer = setTimeout(() => {
          if (!cancelled) {
            setBooting(false);
          }
        }, 3000);

        return () => clearTimeout(safetyTimer);
      } catch (err: any) {
        if (!cancelled) {
          setBooting(false);
          setUseDirectIframe(true);
          if (!fallbackDirectUrl) {
            setSdkError(err?.message || 'Unable to load Server-3 player');
          }
        }
      }
    };

    const cleanupPromise = mountSdk();

    return () => {
      cancelled = true;
      cleanupPromise?.then((fn) => typeof fn === 'function' && fn());
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore destroy failure
        }
        playerRef.current = null;
      }
      if (containerRef.current) {
        containerRef.current.innerHTML = '';
      }
    };
  }, [idInfo, episodeNumber, lang, title, useDirectIframe, fallbackDirectUrl, retrySeed, handleProgressAndSkip]);

  // Listen to direct ani.pm iframe messages when fallback direct iframe is active
  useEffect(() => {
    if (!useDirectIframe) return;

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://ani.pm') return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.ns === 'anipm.player') {
        const d = msg.data || {};
        if (msg.event === 'loaded' || msg.event === 'ready') {
          setBooting(false);
          setSdkError(null);
        }
        if (msg.event === 'languagechange' && (d.lang === 'sub' || d.lang === 'dub')) {
          onLanguageChangeRef.current?.(d.lang);
        }
        if (msg.event === 'ended' && !endedFiredRef.current) {
          endedFiredRef.current = true;
          onEndedRef.current?.();
        }
        if (msg.event === 'error' && d?.message) {
          setBooting(false);
          setSdkError(String(d.message));
        }
        if (msg.event === 'timeupdate' || typeof d.currentTime === 'number') {
          const t = typeof d.currentTime === 'number' ? d.currentTime : 0;
          const dur = typeof d.duration === 'number' ? d.duration : durationRef.current || 0;
          handleProgressAndSkip(t, dur);
        }
      } else if (msg.channel === 'megacloud') {
        if (msg.event === 'time' && typeof msg.time === 'number') {
          handleProgressAndSkip(msg.time, typeof msg.duration === 'number' ? msg.duration : durationRef.current || 0);
        } else if (msg.event === 'complete' && !endedFiredRef.current) {
          endedFiredRef.current = true;
          onEndedRef.current?.();
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [useDirectIframe, handleProgressAndSkip]);

  // Sync AutoPlay, AutoNext & AutoSkip toggles live to SDK / iframe
  useEffect(() => {
    const playOn = settings.autoPlay ?? true;
    if (playerRef.current) {
      try {
        if (playOn) {
          playerRef.current.play?.();
        } else {
          playerRef.current.pause?.();
        }
      } catch {
        // Ignore
      }
    } else if (directIframeRef.current?.contentWindow) {
      try {
        directIframeRef.current.contentWindow.postMessage(
          { ns: 'anipm.player', v: 1, cmd: playOn ? 'play' : 'pause' },
          'https://ani.pm'
        );
      } catch {
        // Ignore
      }
    }
  }, [settings.autoPlay]);

  useEffect(() => {
    if (playerRef.current) {
      try {
        playerRef.current.setAutoNext(settings.autoNext);
      } catch {
        // Ignore
      }
    } else if (directIframeRef.current?.contentWindow) {
      try {
        directIframeRef.current.contentWindow.postMessage(
          { ns: 'anipm.player', v: 1, cmd: 'setAutoNext', args: { on: settings.autoNext } },
          'https://ani.pm'
        );
      } catch {
        // Ignore
      }
    }
  }, [settings.autoNext]);

  useEffect(() => {
    if (playerRef.current) {
      try {
        playerRef.current.setAutoSkip(settings.autoSkipIntro);
      } catch {
        // Ignore
      }
    } else if (directIframeRef.current?.contentWindow) {
      try {
        directIframeRef.current.contentWindow.postMessage(
          { ns: 'anipm.player', v: 1, cmd: 'setAutoSkip', args: { on: settings.autoSkipIntro } },
          'https://ani.pm'
        );
      } catch {
        // Ignore
      }
    }
  }, [settings.autoSkipIntro]);

  if (!idInfo && !fallbackDirectUrl) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-slate-400 bg-black">
        <AlertTriangle className="w-10 h-10 text-amber-400 mb-2" />
        <p className="text-sm font-semibold text-white">Server-3 Embed Unavailable</p>
        <p className="text-xs mt-1 max-w-md mb-4 text-slate-400">
          No valid Server-3 episode reference was returned for this series.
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

  if (sdkError) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-5 sm:p-6 text-center text-slate-400 bg-black">
        <AlertTriangle className="w-9 h-9 text-amber-400 mb-2 shrink-0" />
        <p className="text-sm font-semibold text-white">Server-3 Playback Error</p>
        <p className="text-xs mt-1 max-w-md mb-4 text-slate-400 leading-relaxed">{sdkError}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              setUseDirectIframe(false);
              setSdkError(null);
              setRetrySeed((s) => s + 1);
            }}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl cursor-pointer flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Server-3 Player</span>
          </button>
          {fallbackDirectUrl && (
            <a
              href={fallbackDirectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-emerald-400 font-semibold text-xs rounded-xl inline-flex items-center gap-1.5 border border-slate-700"
            >
              <span>Open Player Directly</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          {onFallbackSwitchServer && (
            <button
              type="button"
              onClick={onFallbackSwitchServer}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white font-semibold text-xs rounded-xl cursor-pointer border border-slate-700"
            >
              Switch to Server-1
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full bg-black overflow-hidden">
      {useDirectIframe && fallbackDirectUrl ? (
        <iframe
          ref={directIframeRef}
          key={`anipm-direct-${fallbackDirectUrl}-${retrySeed}`}
          src={fallbackDirectUrl}
          title={title}
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-write; screen-wake-lock"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => setBooting(false)}
          onError={() => {
            setBooting(false);
            setSdkError('Failed to load direct Server-3 embed.');
          }}
          className="absolute inset-0 w-full h-full border-0 block"
        />
      ) : (
        <div ref={containerRef} className="w-full h-full" />
      )}

      {isSandboxedAncestor && fallbackDirectUrl && !booting && (
        <div className="pointer-events-none absolute top-2.5 right-2.5 z-20">
          <a
            href={fallbackDirectUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="pointer-events-auto inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/80 hover:bg-emerald-500 hover:text-black text-[11px] font-semibold text-emerald-400 border border-emerald-500/40 transition-colors"
            title="Preview is running in a sandboxed iframe; open player in a standalone tab if blocked"
          >
            <span>Open Player Tab</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}

      {booting && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/75 text-slate-300">
          <div className="w-9 h-9 border-3 border-emerald-500/20 border-t-emerald-400 rounded-full animate-spin mb-2.5" />
          <p className="text-xs font-semibold text-white">Loading Official Server-3 Player...</p>
        </div>
      )}
    </div>
  );
};
