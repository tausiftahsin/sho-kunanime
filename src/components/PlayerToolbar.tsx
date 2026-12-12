import React, { useEffect, useState } from 'react';
import { Play, SkipForward, Scissors, Bookmark, Eye, EyeOff, Keyboard } from 'lucide-react';
import { AniSkipResult, PlayerSettings } from '../types/anime';

interface PlayerToolbarProps {
  settings: PlayerSettings;
  onUpdateSettings: (updates: Partial<PlayerSettings>) => void;
  skipData: {
    loading: boolean;
    op?: AniSkipResult;
    ed?: AniSkipResult;
    checked: boolean;
  };
  episodeNumber?: number;
  hasMultipleEpisodes: boolean;
  hasNextEpisode: boolean;
  isSaved?: boolean;
  onToggleSave?: () => void;
  onTriggerSkipOp?: () => void;
  onTriggerSkipEd?: () => void;
  onNotify?: (message: string) => void;
  isLightMode?: boolean;
  showShortcutsHelp?: boolean;
  showSkipVisibilityToggle?: boolean;
}

const KEYBOARD_SHORTCUT_ROWS: Array<{ keys: string[]; label: string; rangeSep?: boolean }> = [
  { keys: ['Space', 'K'], label: 'Play / Pause' },
  { keys: ['←', '→'], label: 'Seek 5s' },
  { keys: ['J', 'L'], label: 'Seek 10s' },
  { keys: ['0', '9'], label: 'Jump to 0–90%', rangeSep: true },
  { keys: ['Home', 'End'], label: 'Start / End' },
  { keys: ['↑', '↓'], label: 'Volume' },
  { keys: ['M'], label: 'Mute' },
  { keys: ['C'], label: 'Subtitles on / off' },
  { keys: ['<', '>'], label: 'Slower / Faster' },
  { keys: [',', '.'], label: 'Frame step (paused)' },
  { keys: ['F'], label: 'Fullscreen' },
  { keys: ['T'], label: 'Theater mode' },
  { keys: ['N', 'P'], label: 'Next / Previous episode' },
];

function detectDesktopOrDesktopMode(): boolean {
  if (typeof window === 'undefined') return false;
  const finePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const ua = navigator.userAgent || '';
  const isMobileUa =
    /Android|iPhone|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua) ||
    (/iPad|Macintosh/i.test(ua) && navigator.maxTouchPoints > 1 && window.innerWidth < 768);
  return Boolean(finePointer || (!isMobileUa && window.innerWidth >= 768));
}

export const PlayerToolbar: React.FC<PlayerToolbarProps> = ({
  settings,
  onUpdateSettings,
  skipData,
  episodeNumber,
  hasNextEpisode,
  isSaved = false,
  onToggleSave,
  onNotify,
  isLightMode = false,
  showShortcutsHelp = true,
  showSkipVisibilityToggle = true,
}) => {
  const autoPlayOn = settings.autoPlay ?? true;
  const autoSkipOn = settings.autoSkipIntro && settings.autoSkipOutro;
  const hideSkipButtons = !!settings.hideSkipButtons;
  const hasIntro = !!skipData.op;
  const hasOutro = !!skipData.ed;

  const [isDesktopCapable, setIsDesktopCapable] = useState<boolean>(() => detectDesktopOrDesktopMode());
  const [shortcutsHovered, setShortcutsHovered] = useState(false);

  useEffect(() => {
    const syncDesktop = () => {
      setIsDesktopCapable(detectDesktopOrDesktopMode());
    };
    syncDesktop();
    window.addEventListener('resize', syncDesktop);
    const mq = window.matchMedia?.('(hover: hover) and (pointer: fine)');
    mq?.addEventListener?.('change', syncDesktop);
    return () => {
      window.removeEventListener('resize', syncDesktop);
      mq?.removeEventListener?.('change', syncDesktop);
    };
  }, []);

  const handleToggleAutoPlay = () => {
    const next = !autoPlayOn;
    onUpdateSettings({ autoPlay: next });
    onNotify?.(`Auto Play ${next ? 'ON' : 'OFF'}`);
  };

  const handleToggleAutoNext = () => {
    const next = !settings.autoNext;
    onUpdateSettings({ autoNext: next });
    onNotify?.(`Auto Next ${next ? 'ON' : 'OFF'}`);
  };

  const handleToggleAutoSkipBoth = () => {
    const next = !autoSkipOn;
    onUpdateSettings({ autoSkipIntro: next, autoSkipOutro: next });
    onNotify?.(`Auto Skip Intro & Outro ${next ? 'ON' : 'OFF'}`);
  };

  const handleToggleHideSkipButtons = () => {
    const next = !hideSkipButtons;
    onUpdateSettings({ hideSkipButtons: next });
    onNotify?.(next ? 'Intro & Outro buttons hidden in player' : 'Intro & Outro buttons visible in player');
  };

  const handleToggleSave = () => {
    onToggleSave?.();
  };

  const idleButtonClass = isLightMode
    ? 'text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100'
    : 'text-zinc-400 hover:text-white hover:bg-zinc-900';

  const activeButtonClass = isLightMode
    ? 'text-emerald-600 bg-emerald-500/15 hover:bg-emerald-500/20'
    : 'text-emerald-400 bg-emerald-500/15 hover:bg-emerald-500/20';

  return (
    <div
      className={`w-full rounded-xl border transition-colors px-2.5 sm:px-3 py-1.5 relative ${
        isLightMode
          ? 'bg-white border-zinc-200 text-zinc-900 shadow-sm'
          : 'bg-[#09090b] border-zinc-800/90 text-zinc-100'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        {/* Left: Minimal status dot + Episode pill */}
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-sm shrink-0 ${
              skipData.loading
                ? 'bg-amber-400 animate-pulse'
                : hasIntro || hasOutro
                  ? 'bg-emerald-500'
                  : isLightMode
                    ? 'bg-zinc-400'
                    : 'bg-zinc-600'
            }`}
            title={
              skipData.loading
                ? 'Checking skip timestamps...'
                : hasIntro || hasOutro
                  ? 'Intro/Outro timestamps ready'
                  : 'Manual skip active'
            }
          />

          <span
            className={`text-[11px] font-mono uppercase tracking-wider truncate ${
              isLightMode ? 'text-zinc-600' : 'text-zinc-400'
            }`}
          >
            {episodeNumber ? `EP ${episodeNumber}` : 'AUTO SKIP'}
          </span>
        </div>

        {/* Right: Compact Icon Controls */}
        <div className="flex items-center gap-1 sm:gap-1.5 ml-auto shrink-0">
          {/* Keyboard Shortcuts Info Button (Strictly PC / Desktop Mode + Strictly Mouse Hover) */}
          {showShortcutsHelp && isDesktopCapable && (
            <div
              className="relative"
              onMouseEnter={() => setShortcutsHovered(true)}
              onMouseLeave={() => setShortcutsHovered(false)}
            >
              <button
                type="button"
                aria-label="Keyboard shortcuts"
                aria-expanded={shortcutsHovered}
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-default ${
                  shortcutsHovered
                    ? isLightMode
                      ? 'bg-zinc-100 text-zinc-950'
                      : 'bg-zinc-900 text-white'
                    : idleButtonClass
                }`}
              >
                <Keyboard className="w-4 h-4" />
              </button>

              {shortcutsHovered && (
                <div
                  role="tooltip"
                  className={`absolute right-0 bottom-full pb-2 z-50 w-72 sm:w-80`}
                >
                  <div
                    className={`rounded-xl border p-3.5 shadow-2xl ${
                      isLightMode
                        ? 'bg-white border-zinc-200 text-zinc-900 shadow-black/15'
                        : 'bg-[#09090b] border-zinc-800 text-zinc-100 shadow-black/80'
                    }`}
                  >
                    <div
                      className={`text-[10px] font-mono font-bold uppercase tracking-[0.12em] mb-2.5 ${
                        isLightMode ? 'text-zinc-500' : 'text-zinc-400'
                      }`}
                    >
                      Keyboard Shortcuts
                    </div>

                    <div className="space-y-1.5">
                      {KEYBOARD_SHORTCUT_ROWS.map((row) => (
                        <div key={row.label} className="flex items-center justify-between gap-3 text-[11px]">
                          <div className="flex items-center gap-1 shrink-0">
                            {row.keys.map((k, idx) => (
                              <React.Fragment key={k}>
                                {idx > 0 && row.rangeSep && (
                                  <span className={isLightMode ? 'text-zinc-400' : 'text-zinc-500'}>–</span>
                                )}
                                <kbd
                                  className={`px-1.5 py-0.5 min-w-[22px] text-center rounded border font-mono text-[10px] font-semibold leading-tight ${
                                    isLightMode
                                      ? 'bg-zinc-100 border-zinc-300 text-zinc-800'
                                      : 'bg-zinc-900 border-zinc-700 text-zinc-200'
                                  }`}
                                >
                                  {k}
                                </kbd>
                              </React.Fragment>
                            ))}
                          </div>
                          <span
                            className={`text-right truncate ${
                              isLightMode ? 'text-zinc-700' : 'text-zinc-300'
                            }`}
                          >
                            {row.label}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div
                      className={`mt-2.5 pt-2 border-t text-[10px] leading-relaxed ${
                        isLightMode
                          ? 'border-zinc-200 text-zinc-500'
                          : 'border-zinc-800 text-zinc-500'
                      }`}
                    >
                      I opens the miniplayer after a click on the player. Scrolled past the player, ↑ ↓ Home End scroll the page again.
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Play: Auto Play */}
          <button
            type="button"
            onClick={handleToggleAutoPlay}
            aria-pressed={autoPlayOn}
            aria-label={`Auto Play: ${autoPlayOn ? 'ON' : 'OFF'}`}
            title={`Auto Play (${autoPlayOn ? 'ON' : 'OFF'})`}
            className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer active:scale-95 ${
              autoPlayOn ? activeButtonClass : idleButtonClass
            }`}
          >
            <Play className="w-4 h-4" />
          </button>

          {/* Next: Auto Next Episode */}
          <button
            type="button"
            onClick={handleToggleAutoNext}
            aria-pressed={settings.autoNext}
            aria-label={`Auto Next: ${settings.autoNext ? 'ON' : 'OFF'}`}
            title={
              hasNextEpisode
                ? `Auto Next Episode (${settings.autoNext ? 'ON' : 'OFF'})`
                : `Auto Next (${settings.autoNext ? 'ON' : 'OFF'}) · Last Episode`
            }
            className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer active:scale-95 ${
              settings.autoNext ? activeButtonClass : idleButtonClass
            }`}
          >
            <SkipForward className="w-4 h-4" />
          </button>

          {/* Scissors: Auto Skip Intro & Outro */}
          <button
            type="button"
            onClick={handleToggleAutoSkipBoth}
            aria-pressed={autoSkipOn}
            aria-label={`Auto Skip Intro & Outro: ${autoSkipOn ? 'ON' : 'OFF'}`}
            title={
              autoSkipOn
                ? 'Auto Skip Intro & Outro: ON'
                : 'Auto Skip Intro & Outro: OFF'
            }
            className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer active:scale-95 ${
              autoSkipOn ? activeButtonClass : idleButtonClass
            }`}
          >
            <Scissors className="w-4 h-4" />
          </button>

          {/* Eye / EyeOff: ONLY visible in Custom Player when Auto Skip Intro & Outro is OFF */}
          {showSkipVisibilityToggle && !autoSkipOn && (
            <button
              type="button"
              onClick={handleToggleHideSkipButtons}
              aria-pressed={hideSkipButtons}
              aria-label={hideSkipButtons ? 'Show Intro & Outro buttons in player' : 'Hide Intro & Outro buttons in player'}
              title={
                hideSkipButtons
                  ? 'Intro & Outro Buttons: HIDDEN (click to show)'
                  : 'Intro & Outro Buttons: VISIBLE (click to hide)'
              }
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer active:scale-95 ${
                hideSkipButtons ? activeButtonClass : idleButtonClass
              }`}
            >
              {hideSkipButtons ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          )}

          {/* Bookmark: Save Anime to Watchlist */}
          {onToggleSave && (
            <button
              type="button"
              onClick={handleToggleSave}
              aria-pressed={isSaved}
              aria-label={isSaved ? 'Remove from Saved' : 'Save Anime'}
              title={isSaved ? 'Saved in Watchlist (click to remove)' : 'Save Anime to Watchlist'}
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer active:scale-95 ${
                isSaved ? activeButtonClass : idleButtonClass
              }`}
            >
              <Bookmark className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
