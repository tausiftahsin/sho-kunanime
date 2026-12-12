import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { AniSkipResult, PlayerControllerHandle, PlayerSettings } from '../types/anime';

interface MegaplayOriginalPlayerProps {
  embedUrl: string;
  title: string;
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
  onSwitchToDirectHls?: () => void;
  controllerRef?: React.MutableRefObject<PlayerControllerHandle | null>;
}

export const MegaplayOriginalPlayer: React.FC<MegaplayOriginalPlayerProps> = ({
  embedUrl,
  title,
  initialTime = 0,
  settings,
  skipData,
  onTimeUpdate,
  onEnded,
  onSwitchToDirectHls,
  controllerRef,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const currentTimeRef = useRef(0);
  const durationRef = useRef(0);
  const hasSkippedOpRef = useRef(false);
  const hasSkippedEdRef = useRef(false);
  const endedFiredRef = useRef(false);
  const initialAutoPlayRef = useRef(settings.autoPlay ?? true);
  const initialHideSkipRef = useRef(Boolean(settings.hideSkipButtons));

  const initialTimeRef = useRef(initialTime);
  const settingsRef = useRef(settings);
  const skipDataRef = useRef(skipData);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  const onEndedRef = useRef(onEnded);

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
    onTimeUpdateRef.current = onTimeUpdate;
  }, [onTimeUpdate]);

  useEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);

  useEffect(() => {
    initialAutoPlayRef.current = settings.autoPlay ?? true;
    initialHideSkipRef.current = Boolean(settings.hideSkipButtons);
  }, [embedUrl]);

  const proxiedEmbedUrl = useMemo(() => {
    if (!embedUrl) return '';
    const autoPlayFlag = initialAutoPlayRef.current ? '1' : '0';
    const hideSkipFlag = initialHideSkipRef.current ? '1' : '0';
    return `/api/player/embed?url=${encodeURIComponent(embedUrl)}&bypass_host=1&autoPlay=${autoPlayFlag}&hideSkip=${hideSkipFlag}`;
  }, [embedUrl]);

  const syncSkipData = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const op = skipDataRef.current?.op;
    const ed = skipDataRef.current?.ed;
    const autoSkip = Boolean(settingsRef.current.autoSkipIntro && settingsRef.current.autoSkipOutro);
    try {
      win.postMessage(
        {
          cmd: 'SKP_DATA',
          value: {
            intro: op ? [op.interval.startTime, op.interval.endTime] : null,
            outro: ed ? [ed.interval.startTime, ed.interval.endTime] : null,
          },
          auto: autoSkip,
        },
        window.location.origin
      );
      win.postMessage(
        {
          cmd: 'HIDE_SKIP',
          value: Boolean(settingsRef.current.hideSkipButtons),
        },
        window.location.origin
      );
    } catch {
      // Ignore postMessage failures during boot
    }
  }, []);

  const postSeek = useCallback((seconds: number) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const clamped = Math.max(0, seconds);
    currentTimeRef.current = clamped;
    try {
      // e1-player.min.js expects JSON.stringify({ event: 'seek', time })
      win.postMessage(JSON.stringify({ event: 'seek', time: clamped }), window.location.origin);
      // handle-bridge.min.js supports { cmd: 'SEEK', value }
      win.postMessage({ cmd: 'SEEK', value: clamped }, window.location.origin);
    } catch {
      // Ignore cross-frame post failures
    }
  }, []);

  const skipIntro = useCallback(() => {
    const op = skipDataRef.current?.op;
    if (op) {
      hasSkippedOpRef.current = true;
      seekToAndUpdate(op.interval.endTime);
    } else {
      seekToAndUpdate((currentTimeRef.current || 0) + 85);
    }
    function seekToAndUpdate(t: number) {
      postSeek(t);
    }
  }, [postSeek]);

  const skipOutro = useCallback(() => {
    const ed = skipDataRef.current?.ed;
    const dur = durationRef.current || 0;
    if (ed) {
      hasSkippedEdRef.current = true;
      const target = dur > 5 ? Math.min(ed.interval.endTime, Math.max(0, dur - 1)) : ed.interval.endTime;
      postSeek(target);
    } else if (dur > 10) {
      postSeek(Math.max(0, dur - 2));
    } else {
      postSeek((currentTimeRef.current || 0) + 85);
    }
  }, [postSeek]);

  useEffect(() => {
    if (!controllerRef) return;
    controllerRef.current = { seekTo: postSeek, skipIntro, skipOutro };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, postSeek, skipIntro, skipOutro]);

  useEffect(() => {
    setLoading(true);
    setLoadFailed(false);
    currentTimeRef.current = 0;
    durationRef.current = 0;
    hasSkippedOpRef.current = false;
    hasSkippedEdRef.current = false;
    endedFiredRef.current = false;

    const timer = setTimeout(() => {
      setLoading(false);
    }, 2800);
    return () => clearTimeout(timer);
  }, [proxiedEmbedUrl, reloadNonce]);

  // Sync skip intervals, hideSkipButtons & autoPlay state live
  useEffect(() => {
    syncSkipData();
  }, [settings.autoSkipIntro, settings.autoSkipOutro, settings.hideSkipButtons, skipData?.op, skipData?.ed, syncSkipData]);

  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ cmd: (settings.autoPlay ?? true) ? 'PLAY' : 'PAUSE' }, window.location.origin);
    } catch {
      // Ignore
    }
  }, [settings.autoPlay]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      let msg: any = event.data;
      if (typeof msg === 'string') {
        try {
          msg = JSON.parse(msg);
        } catch {
          return;
        }
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.event === 'PLAYER_READY') {
        setLoading(false);
        syncSkipData();
        if (initialTimeRef.current > 5) {
          postSeek(initialTimeRef.current);
        }
      }

      const t =
        typeof msg.time === 'number'
          ? msg.time
          : typeof msg.currentTime === 'number'
            ? msg.currentTime
            : null;
      const d = typeof msg.duration === 'number' ? msg.duration : durationRef.current || 0;

      if (t !== null) {
        currentTimeRef.current = t;
        if (d > 0) durationRef.current = d;
        if (t > 0) {
          onTimeUpdateRef.current?.(t, d);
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
            postSeek(op.interval.endTime);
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
            const target = d > 5 ? Math.min(ed.interval.endTime, Math.max(0, d - 1)) : ed.interval.endTime;
            postSeek(target);
          }
        }
      }

      if ((msg.event === 'complete' || msg.playerStatus === 'Ended') && !endedFiredRef.current) {
        endedFiredRef.current = true;
        onEndedRef.current?.();
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [postSeek, syncSkipData]);

  if (!proxiedEmbedUrl) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-slate-400 bg-black">
        <AlertTriangle className="w-10 h-10 text-amber-400 mb-2" />
        <p className="text-sm font-semibold text-white">Server-1 Original Embed Unavailable</p>
        <p className="text-xs mt-1 max-w-md mb-4 text-slate-400">
          No embed link was returned for this episode.
        </p>
        {onSwitchToDirectHls && (
          <button
            type="button"
            onClick={onSwitchToDirectHls}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl cursor-pointer"
          >
            Switch to Direct HTML5 HLS
          </button>
        )}
      </div>
    );
  }

  if (loadFailed) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-slate-400 bg-black">
        <AlertTriangle className="w-10 h-10 text-amber-400 mb-2" />
        <p className="text-sm font-semibold text-white">Server-1 Original Player Error</p>
        <p className="text-xs mt-1 max-w-md mb-4 text-slate-400">
          The original embed failed to load. You can retry or switch to Direct HTML5 HLS.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl cursor-pointer flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Player</span>
          </button>
          {onSwitchToDirectHls && (
            <button
              type="button"
              onClick={onSwitchToDirectHls}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white font-semibold text-xs rounded-xl cursor-pointer border border-slate-700"
            >
              Use Direct HTML5 HLS
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full bg-black overflow-hidden">
      <iframe
        ref={iframeRef}
        key={`megaplay-orig-${proxiedEmbedUrl}-${reloadNonce}`}
        src={proxiedEmbedUrl}
        title={title}
        allow="autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-write; screen-wake-lock"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={() => {
          setLoading(false);
          syncSkipData();
          setTimeout(syncSkipData, 1000);
          if (initialTimeRef.current > 5) {
            setTimeout(() => postSeek(initialTimeRef.current), 1200);
          }
        }}
        onError={() => {
          setLoading(false);
          setLoadFailed(true);
        }}
        className="absolute inset-0 w-full h-full border-0 block"
      />

      {loading && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/75 text-slate-300">
          <div className="w-9 h-9 border-3 border-emerald-500/20 border-t-emerald-400 rounded-full animate-spin mb-2.5" />
          <p className="text-xs font-semibold text-white">Loading Official Server-1 Player...</p>
        </div>
      )}
    </div>
  );
};
