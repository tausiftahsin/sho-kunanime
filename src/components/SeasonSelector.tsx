import React from 'react';
import { AnimeSeasonEntry } from '../types/anime';
import { Layers, Play } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

interface SeasonSelectorProps {
  seasons: AnimeSeasonEntry[];
  onSelectSeason: (animeId: number) => void;
  isLightMode?: boolean;
}

export const SeasonSelector: React.FC<SeasonSelectorProps> = ({
  seasons,
  onSelectSeason,
  isLightMode: isLightModeProp,
}) => {
  const { isLightMode: themeLightMode } = useTheme();
  const isLightMode = isLightModeProp ?? themeLightMode;

  if (!seasons || seasons.length <= 1) {
    return null;
  }

  return (
    <section
      aria-label="Anime Seasons"
      className={`w-full rounded-xl border p-4 sm:p-5 transition-colors ${
        isLightMode
          ? 'bg-white border-zinc-200 text-zinc-900 shadow-sm'
          : 'bg-[#09090b] border-zinc-800/90 text-zinc-100'
      }`}
    >
      <div className="flex items-center justify-between gap-3 mb-3.5">
        <h3
          className={`text-sm font-bold tracking-tight flex items-center gap-2 ${
            isLightMode ? 'text-zinc-950' : 'text-white'
          }`}
        >
          <Layers className="w-4 h-4 text-emerald-500 dark:text-emerald-400 shrink-0" />
          <span>Seasons &amp; Movies</span>
          <span className="text-xs font-mono font-medium text-emerald-500 tabular-nums">
            ({seasons.length})
          </span>
        </h3>
      </div>

      <div className="flex gap-2.5 overflow-x-auto pb-1 snap-x snap-mandatory sm:grid sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 sm:overflow-visible sm:pb-0">
        {seasons.map((season) => {
          const isCurrent = season.isCurrent;
          const metaParts: string[] = [];
          if (season.year) metaParts.push(String(season.year));
          if (season.format) metaParts.push(season.format);
          if (season.episodes) metaParts.push(`${season.episodes} eps`);

          return (
            <button
              key={`season-card-${season.animeId}`}
              type="button"
              onClick={() => {
                if (!isCurrent) onSelectSeason(season.animeId);
              }}
              aria-current={isCurrent ? 'page' : undefined}
              className={`group relative overflow-hidden rounded-xl text-left transition-all shrink-0 w-[215px] sm:w-auto min-h-[78px] p-3 flex flex-col justify-between snap-start border cursor-pointer active:scale-[0.98] ${
                isCurrent
                  ? 'border-emerald-400 ring-1 ring-emerald-400/70 shadow-md shadow-emerald-500/20 bg-black'
                  : isLightMode
                    ? 'border-zinc-300 bg-zinc-950 hover:border-emerald-500/70'
                    : 'border-zinc-800 bg-black hover:border-zinc-600'
              }`}
            >
              {/* Poster Background */}
              {season.poster && (
                <img
                  src={season.poster}
                  alt=""
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className={`absolute inset-0 w-full h-full object-cover object-center transition-transform duration-300 group-hover:scale-105 ${
                    isCurrent ? 'opacity-45' : 'opacity-30 group-hover:opacity-40'
                  }`}
                />
              )}

              {/* Dark Readability Scrim */}
              <div
                className={`absolute inset-0 ${
                  isCurrent
                    ? 'bg-gradient-to-r from-[#071510]/95 via-[#091812]/80 to-black/55'
                    : 'bg-gradient-to-r from-black/90 via-black/75 to-black/45'
                }`}
              />

              {/* Card Foreground */}
              <div className="relative z-10 flex items-center justify-between gap-2 mb-1">
                <span
                  className={`text-[11px] font-mono font-bold uppercase tracking-wider truncate ${
                    isCurrent ? 'text-emerald-400' : 'text-slate-300 group-hover:text-white'
                  }`}
                >
                  {season.seasonLabel || 'Season'}
                </span>

                {isCurrent && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-300 shrink-0">
                    <Play className="w-2.5 h-2.5 fill-emerald-300" />
                    <span>Active</span>
                  </span>
                )}
              </div>

              <div className="relative z-10 space-y-0.5">
                <div className="text-xs sm:text-[13px] font-bold text-white leading-snug line-clamp-1">
                  {season.title}
                </div>
                {metaParts.length > 0 && (
                  <div className="text-[11px] text-slate-300/80 tabular-nums truncate">
                    {metaParts.join(' · ')}
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
