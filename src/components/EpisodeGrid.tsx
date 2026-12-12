import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Episode } from '../types/anime';
import {
  Search,
  ChevronDown,
  Captions,
  Mic,
  List,
  LayoutGrid,
  Eye,
  EyeOff,
  X,
  Play,
} from 'lucide-react';
import { getWatchHistory } from '../services/storage';
import { useTheme } from '../context/ThemeContext';

interface EpisodeGridProps {
  episodes: Episode[];
  animeId: number;
  currentEpisodeNumber?: number;
  onSelectEpisode: (episodeNumber: number) => void;
  isLightMode?: boolean;
  layoutVariant?: 'sidebar' | 'wide';
  fallbackThumbnail?: string;
}

const CHUNK_SIZE = 100;

function formatEpisodeAirDate(raw?: string): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
    .toUpperCase();
}

export const EpisodeGrid: React.FC<EpisodeGridProps> = ({
  episodes,
  animeId,
  currentEpisodeNumber,
  onSelectEpisode,
  isLightMode: isLightModeProp,
  layoutVariant = 'wide',
  fallbackThumbnail,
}) => {
  const { isLightMode: themeLightMode } = useTheme();
  const isLightMode = isLightModeProp ?? themeLightMode;
  const isSidebar = layoutVariant === 'sidebar';
  const isDetailedTier = episodes.length > 0 && episodes.length <= 20;

  const [filterQuery, setFilterQuery] = useState('');
  const [audioFilter, setAudioFilter] = useState<'all' | 'sub' | 'dub'>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() =>
    episodes.length > 0 && episodes.length <= 20 ? 'list' : 'grid'
  );
  const [showFillers, setShowFillers] = useState(true);
  const [blurSpoilers, setBlurSpoilers] = useState(false);
  const [rangeMenuOpen, setRangeMenuOpen] = useState(false);
  const [activeChunkIndex, setActiveChunkIndex] = useState(0);

  const rangeDropdownRef = useRef<HTMLDivElement>(null);
  const prevAnimeForModeRef = useRef<{ animeId: number; isDetailed: boolean }>({
    animeId,
    isDetailed: isDetailedTier,
  });

  useEffect(() => {
    const prev = prevAnimeForModeRef.current;
    if (prev.animeId !== animeId || prev.isDetailed !== isDetailedTier) {
      prevAnimeForModeRef.current = { animeId, isDetailed: isDetailedTier };
      setViewMode(isDetailedTier ? 'list' : 'grid');
    }
  }, [animeId, isDetailedTier]);

  const history = getWatchHistory();
  const lastWatchedEp = history[animeId]?.episodeNumber;

  const hasAnyDub = useMemo(
    () => episodes.some((ep) => Boolean(ep.embed_url?.dub)),
    [episodes]
  );

  const hasAnySub = useMemo(
    () => episodes.some((ep) => Boolean(ep.embed_url?.sub)),
    [episodes]
  );

  const hasAnyFiller = useMemo(
    () => episodes.some((ep) => Boolean(ep.is_filler)),
    [episodes]
  );

  // Filter episodes by audio type first
  const audioFilteredEpisodes = useMemo(() => {
    if (audioFilter === 'all') return episodes;
    if (audioFilter === 'dub') {
      return episodes.filter((ep) => Boolean(ep.embed_url?.dub));
    }
    return episodes.filter((ep) => Boolean(ep.embed_url?.sub) || !ep.embed_url?.dub);
  }, [episodes, audioFilter]);

  // Reset audio filter if chosen audio doesn't exist on newly loaded series
  useEffect(() => {
    if (audioFilter === 'dub' && !hasAnyDub) {
      setAudioFilter('all');
    }
  }, [audioFilter, hasAnyDub]);

  // Compute 100-episode range chunks (e.g. 1-100, 101-200, ...)
  const chunks = useMemo(() => {
    const list = audioFilteredEpisodes;
    if (list.length === 0) return [];
    const total = list.length;
    const result: Array<{ index: number; label: string; startIdx: number; endIdx: number }> = [];
    for (let start = 0, idx = 0; start < total; start += CHUNK_SIZE, idx++) {
      const end = Math.min(start + CHUNK_SIZE, total);
      const firstEpNum = list[start].number;
      const lastEpNum = list[end - 1].number;
      result.push({
        index: idx,
        label: `${firstEpNum}-${lastEpNum}`,
        startIdx: start,
        endIdx: end,
      });
    }
    return result;
  }, [audioFilteredEpisodes]);

  // Keep active chunk aligned with the currently playing episode
  useEffect(() => {
    if (currentEpisodeNumber === undefined || audioFilteredEpisodes.length === 0) {
      setActiveChunkIndex(0);
      return;
    }
    const foundPos = audioFilteredEpisodes.findIndex((ep) => ep.number === currentEpisodeNumber);
    if (foundPos >= 0) {
      setActiveChunkIndex(Math.floor(foundPos / CHUNK_SIZE));
    } else {
      setActiveChunkIndex(0);
    }
  }, [currentEpisodeNumber, animeId, audioFilteredEpisodes]);

  // Close range dropdown on outside click
  useEffect(() => {
    if (!rangeMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (rangeDropdownRef.current && !rangeDropdownRef.current.contains(e.target as Node)) {
        setRangeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [rangeMenuOpen]);

  const safeChunkIndex =
    chunks.length > 0 ? Math.min(activeChunkIndex, chunks.length - 1) : 0;
  const activeChunk = chunks[safeChunkIndex] || null;

  // Apply search query across ALL matching episodes when searching, or show active 100-ep chunk
  const visibleEpisodes = useMemo(() => {
    const q = filterQuery.toLowerCase().trim();
    if (q) {
      return audioFilteredEpisodes.filter(
        (ep) =>
          ep.number.toString().includes(q) ||
          ep.title.toLowerCase().includes(q) ||
          (ep.description && ep.description.toLowerCase().includes(q)) ||
          (ep.jp_title && ep.jp_title.toLowerCase().includes(q))
      );
    }
    if (!activeChunk) return audioFilteredEpisodes;
    return audioFilteredEpisodes.slice(activeChunk.startIdx, activeChunk.endIdx);
  }, [audioFilteredEpisodes, filterQuery, activeChunk]);

  const needsWideCells = useMemo(() => {
    const maxNum = episodes.reduce((max, ep) => Math.max(max, ep.number), 0);
    return maxNum >= 1000;
  }, [episodes]);

  const gridColsClass = needsWideCells
    ? isSidebar
      ? 'grid-cols-[repeat(auto-fill,minmax(44px,1fr))]'
      : 'grid-cols-[repeat(auto-fill,minmax(50px,1fr))]'
    : isSidebar
      ? 'grid-cols-[repeat(auto-fill,minmax(35px,1fr))]'
      : 'grid-cols-[repeat(auto-fill,minmax(42px,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(44px,1fr))]';

  const handleEyeToggle = () => {
    if (isDetailedTier) {
      setBlurSpoilers((prev) => !prev);
    } else {
      setShowFillers((prev) => !prev);
    }
  };

  const eyeIsActiveGreen = isDetailedTier ? blurSpoilers : false;
  const eyeTitle = isDetailedTier
    ? blurSpoilers
      ? 'Spoiler blur enabled (click to reveal thumbnails & descriptions)'
      : 'Hide episode thumbnails & descriptions (anti-spoiler)'
    : showFillers
      ? hasAnyFiller
        ? 'Filler highlights enabled (click to hide)'
        : 'Filler highlighting enabled'
      : 'Show filler highlights';

  return (
    <div
      className={`w-full rounded-xl border ${isSidebar ? 'p-3.5' : 'p-4'} transition-colors ${
        isLightMode
          ? 'bg-white border-zinc-200 text-zinc-900'
          : 'bg-[#09090b] border-zinc-800/90 text-zinc-100'
      }`}
    >
      {/* Top Header Row: Title, Count Badge, Range Selector & Toolbar Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3">
        {/* Left: Episodes Title + Total Count + Range Selector (hidden when <= 20 episodes fit in 1 range) */}
        <div className="flex items-center gap-2 flex-wrap">
          <h3
            className={`text-base sm:text-lg font-bold tracking-tight ${
              isLightMode ? 'text-zinc-950' : 'text-white'
            }`}
          >
            Episodes
          </h3>

          <span
            className={`px-2 py-0.5 rounded-md font-mono text-xs font-semibold tabular-nums ${
              isLightMode
                ? 'bg-zinc-100 text-zinc-700 border border-zinc-200'
                : 'bg-white/[0.08] text-zinc-300 border border-white/[0.08]'
            }`}
          >
            {episodes.length}
          </span>

          {chunks.length > 1 && (
            <div ref={rangeDropdownRef} className="relative">
              <button
                type="button"
                onClick={() => setRangeMenuOpen((o) => !o)}
                aria-expanded={rangeMenuOpen}
                aria-label="Select episode range"
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-mono text-xs font-semibold tabular-nums border transition-colors cursor-pointer ${
                  isLightMode
                    ? 'bg-zinc-100 hover:bg-zinc-200 border-zinc-300 text-zinc-800'
                    : 'bg-[#111111] hover:bg-zinc-900 border-zinc-800 text-white'
                }`}
              >
                <span>{activeChunk?.label}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${
                    rangeMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {rangeMenuOpen && (
                <div
                  className={`absolute left-0 mt-1.5 z-30 min-w-[130px] max-h-60 overflow-y-auto rounded-lg border shadow-2xl p-1 ${
                    isLightMode
                      ? 'bg-white border-zinc-200'
                      : 'bg-[#09090b] border-zinc-800'
                  }`}
                >
                  {chunks.map((chunk) => {
                    const isSelected = chunk.index === safeChunkIndex;
                    return (
                      <button
                        key={chunk.label}
                        type="button"
                        onClick={() => {
                          setActiveChunkIndex(chunk.index);
                          setRangeMenuOpen(false);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-md font-mono text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-500 text-black font-bold'
                            : isLightMode
                              ? 'text-zinc-700 hover:bg-zinc-100'
                              : 'text-zinc-300 hover:bg-zinc-900 hover:text-white'
                        }`}
                      >
                        {chunk.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: ALL / SUB / DUB filter pills + List/Grid Toggle + Eye Spoiler/Filler Toggle */}
        <div className="flex items-center gap-1.5 ml-auto">
          {/* Audio Filter Group */}
          <div
            className={`flex items-center p-0.5 rounded-lg border ${
              isLightMode
                ? 'bg-zinc-100 border-zinc-200'
                : 'bg-[#111111] border-zinc-800'
            }`}
          >
            <button
              type="button"
              onClick={() => setAudioFilter('all')}
              className={`px-2 py-1 rounded-md text-[11px] font-bold uppercase tracking-wide transition-colors cursor-pointer ${
                audioFilter === 'all'
                  ? isLightMode
                    ? 'bg-zinc-900 text-white'
                    : 'bg-white/15 text-white'
                  : isLightMode
                    ? 'text-zinc-500 hover:text-zinc-900'
                    : 'text-zinc-400 hover:text-white'
              }`}
              title="Show all episodes"
            >
              ALL
            </button>

            <button
              type="button"
              onClick={() => hasAnySub && setAudioFilter('sub')}
              disabled={!hasAnySub}
              title={hasAnySub ? 'Filter Subtitled episodes' : 'No SUB info'}
              className={`p-1.5 rounded-md transition-colors ${
                !hasAnySub
                  ? 'opacity-35 cursor-not-allowed text-zinc-500'
                  : audioFilter === 'sub'
                    ? isLightMode
                      ? 'bg-zinc-900 text-white cursor-pointer'
                      : 'bg-white/15 text-emerald-400 cursor-pointer'
                    : isLightMode
                      ? 'text-zinc-500 hover:text-zinc-900 cursor-pointer'
                      : 'text-zinc-400 hover:text-white cursor-pointer'
              }`}
            >
              <Captions className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => hasAnyDub && setAudioFilter('dub')}
              disabled={!hasAnyDub}
              title={hasAnyDub ? 'Filter English Dubbed episodes' : 'Dub unavailable'}
              className={`p-1.5 rounded-md transition-colors ${
                !hasAnyDub
                  ? 'opacity-35 cursor-not-allowed text-zinc-500'
                  : audioFilter === 'dub'
                    ? isLightMode
                      ? 'bg-zinc-900 text-white cursor-pointer'
                      : 'bg-white/15 text-emerald-400 cursor-pointer'
                    : isLightMode
                      ? 'text-zinc-500 hover:text-zinc-900 cursor-pointer'
                      : 'text-zinc-400 hover:text-white cursor-pointer'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Grid / List View Switcher */}
          <button
            type="button"
            onClick={() => setViewMode((v) => (v === 'grid' ? 'list' : 'grid'))}
            title={viewMode === 'grid' ? 'Switch to detailed episode list' : 'Switch to compact number grid'}
            aria-label={viewMode === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              viewMode === 'list' && !isDetailedTier
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500 dark:text-emerald-400'
                : isLightMode
                  ? 'bg-zinc-100 hover:bg-zinc-200 border-zinc-200 text-zinc-600'
                  : 'bg-[#111111] hover:bg-zinc-900 border-zinc-800 text-zinc-300'
            }`}
          >
            {viewMode === 'grid' ? <List className="w-4 h-4" /> : <LayoutGrid className="w-4 h-4" />}
          </button>

          {/* Eye Button: Spoiler Blur (when <= 20 eps) or Filler Highlighting */}
          <button
            type="button"
            onClick={handleEyeToggle}
            aria-pressed={isDetailedTier ? blurSpoilers : showFillers}
            title={eyeTitle}
            aria-label={eyeTitle}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              eyeIsActiveGreen
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-500 dark:text-emerald-400'
                : !isDetailedTier && showFillers && hasAnyFiller
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-500 dark:text-amber-400'
                  : isLightMode
                    ? 'bg-zinc-100 hover:bg-zinc-200 border-zinc-200 text-zinc-600'
                    : 'bg-[#111111] hover:bg-zinc-900 border-zinc-800 text-zinc-300'
            }`}
          >
            {isDetailedTier ? (
              blurSpoilers ? (
                <EyeOff className="w-4 h-4" />
              ) : (
                <Eye className="w-4 h-4" />
              )
            ) : showFillers ? (
              <Eye className="w-4 h-4" />
            ) : (
              <EyeOff className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Full-Width Episode Search Input */}
      <div className="relative mb-3">
        <input
          type="text"
          placeholder="Search episodes..."
          value={filterQuery}
          onChange={(e) => setFilterQuery(e.target.value)}
          className={`w-full pl-3.5 pr-9 py-2 text-xs rounded-lg border focus:outline-none focus:border-emerald-500/70 transition-colors ${
            isLightMode
              ? 'bg-zinc-100 border-zinc-200 text-zinc-950 placeholder:text-zinc-500'
              : 'bg-black border-zinc-800 text-zinc-100 placeholder:text-zinc-500'
          }`}
        />
        {filterQuery ? (
          <button
            type="button"
            onClick={() => setFilterQuery('')}
            aria-label="Clear episode search"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
        )}
      </div>

      {/* Episodes Body */}
      {visibleEpisodes.length === 0 ? (
        <div className="text-center py-8 text-xs text-zinc-500">
          No episodes match {filterQuery ? `"${filterQuery}"` : 'this filter'}.
        </div>
      ) : viewMode === 'grid' ? (
        <div
          className={`grid ${gridColsClass} gap-1.5 ${
            isSidebar ? 'max-h-[420px] lg:max-h-[500px] xl:max-h-[540px]' : 'max-h-[400px]'
          } overflow-y-auto pr-1`}
        >
          {visibleEpisodes.map((ep) => {
            const isCurrent = currentEpisodeNumber === ep.number;
            const isFiller = showFillers && Boolean(ep.is_filler);
            const hasWatched =
              !isCurrent && lastWatchedEp !== undefined && lastWatchedEp >= ep.number;

            const outerColorClass = isCurrent
              ? 'bg-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.3)]'
              : isFiller
                ? isLightMode
                  ? 'bg-amber-400 hover:bg-amber-500'
                  : 'bg-amber-500/75 hover:bg-amber-400'
                : hasWatched
                  ? isLightMode
                    ? 'bg-emerald-400/70 hover:bg-emerald-500'
                    : 'bg-emerald-500/40 hover:bg-emerald-400/70'
                  : isLightMode
                    ? 'bg-zinc-300 hover:bg-zinc-400'
                    : 'bg-zinc-800 hover:bg-zinc-600';

            const innerColorClass = isCurrent
              ? 'bg-emerald-500 text-black font-extrabold'
              : isFiller
                ? isLightMode
                  ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold'
                  : 'bg-[#1a1306] hover:bg-[#261b08] text-amber-400 font-bold'
                : hasWatched
                  ? isLightMode
                    ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold'
                    : 'bg-[#081510] hover:bg-[#0e221a] text-emerald-300 font-semibold'
                  : isLightMode
                    ? 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800 font-medium'
                    : 'bg-[#111111] hover:bg-zinc-900 text-zinc-300 hover:text-white font-medium';

            return (
              <button
                key={ep.id || ep.number}
                type="button"
                onClick={() => onSelectEpisode(ep.number)}
                title={
                  isFiller
                    ? `Episode ${ep.number}: ${ep.title} (Filler)`
                    : `Episode ${ep.number}: ${ep.title}`
                }
                className={`${isSidebar ? 'h-9 sm:h-10' : 'h-10 sm:h-11'} p-[1px] rounded-tr-[5px] rounded-br-[5px] rounded-bl-[5px] [clip-path:polygon(7px_0,100%_0,100%_100%,0_100%,0_7px)] transition-all active:scale-95 cursor-pointer ${outerColorClass}`}
              >
                <span
                  className={`flex items-center justify-center w-full h-full rounded-tr-[4px] rounded-br-[4px] rounded-bl-[4px] [clip-path:polygon(6.5px_0,100%_0,100%_100%,0_100%,0_6.5px)] font-mono text-xs sm:text-[13px] tabular-nums transition-colors ${innerColorClass}`}
                >
                  {ep.number}
                </span>
              </button>
            );
          })}
        </div>
      ) : isDetailedTier ? (
        /* Detailed Cards Mode (max 20 episodes): Thumbnail + Number & Title + Description + Badges & Air Date */
        <div
          className={`space-y-2 ${
            isSidebar ? 'max-h-[460px] lg:max-h-[540px] xl:max-h-[580px]' : 'max-h-[480px]'
          } overflow-y-auto pr-1`}
        >
          {visibleEpisodes.map((ep) => {
            const isCurrent = currentEpisodeNumber === ep.number;
            const isFiller = showFillers && Boolean(ep.is_filler);
            const paddedNum = String(ep.number).padStart(2, '0');
            const epTitleText = ep.title || `Episode ${ep.number}`;
            const thumbSrc = ep.thumbnail || fallbackThumbnail || '';
            const formattedDate = formatEpisodeAirDate(ep.airDate);
            const epDesc = ep.description?.trim() || '';

            return (
              <button
                key={ep.id || ep.number}
                type="button"
                onClick={() => onSelectEpisode(ep.number)}
                className={`w-full flex items-stretch gap-3 p-2.5 rounded-xl border text-left transition-all cursor-pointer active:scale-[0.99] ${
                  isCurrent
                    ? isLightMode
                      ? 'bg-emerald-50 border-emerald-500 shadow-sm'
                      : 'bg-emerald-500/10 border-emerald-500/80 shadow-md shadow-emerald-950/20'
                    : isLightMode
                      ? 'bg-zinc-50 hover:bg-zinc-100 border-zinc-200'
                      : 'bg-[#111111] hover:bg-zinc-900/90 border-zinc-800/90'
                }`}
              >
                {/* Episode Thumbnail with Anti-Spoiler Blur Support */}
                <div className="relative w-[104px] sm:w-[114px] aspect-video rounded-lg overflow-hidden bg-zinc-900 shrink-0 border border-white/10">
                  {thumbSrc ? (
                    <img
                      src={thumbSrc}
                      alt={epTitleText}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className={`w-full h-full object-cover transition-[filter,transform] duration-200 ${
                        blurSpoilers ? 'blur-md scale-110 brightness-75' : ''
                      }`}
                    />
                  ) : (
                    <div
                      className={`w-full h-full flex items-center justify-center font-mono text-xs font-bold text-zinc-500 ${
                        blurSpoilers ? 'blur-sm' : ''
                      }`}
                    >
                      EP {paddedNum}
                    </div>
                  )}

                  {isCurrent && (
                    <div className="absolute inset-0 bg-black/35 flex items-center justify-center z-10">
                      <div className="w-7 h-7 rounded-md bg-emerald-500/95 border border-emerald-300/60 flex items-center justify-center shadow-lg">
                        <Play className="w-3.5 h-3.5 fill-black text-black ml-0.5" />
                      </div>
                    </div>
                  )}
                </div>

                {/* Right Details: Sharp Title, Blur-Sensitive Description, SUB/DUB & Air Date */}
                <div className="min-w-0 flex-1 flex flex-col justify-between gap-1 py-0.5">
                  <div>
                    <h4
                      className={`text-xs font-bold leading-snug line-clamp-1 ${
                        isCurrent
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : isLightMode
                            ? 'text-zinc-950'
                            : 'text-white'
                      }`}
                      title={`${paddedNum}. ${epTitleText}`}
                    >
                      {paddedNum}. {epTitleText}
                    </h4>

                    {epDesc ? (
                      <p
                        className={`mt-1 text-[11px] leading-snug line-clamp-2 transition-[filter,opacity] duration-200 ${
                          isLightMode ? 'text-zinc-600' : 'text-zinc-400'
                        } ${blurSpoilers ? 'blur-[5px] select-none opacity-75' : ''}`}
                      >
                        {epDesc}
                      </p>
                    ) : (
                      <p
                        className={`mt-1 text-[11px] leading-snug line-clamp-2 transition-[filter,opacity] duration-200 ${
                          isLightMode ? 'text-zinc-500' : 'text-zinc-500'
                        } ${blurSpoilers ? 'blur-[5px] select-none opacity-75' : ''}`}
                      >
                        Episode {ep.number} stream ready
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {(ep.embed_url?.sub || !ep.embed_url?.dub) && (
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10px] font-bold uppercase ${
                            isLightMode
                              ? 'bg-zinc-200 text-zinc-800'
                              : 'bg-zinc-800/90 text-zinc-200 border border-zinc-700/70'
                          }`}
                        >
                          <Captions className="w-2.5 h-2.5" />
                          <span>SUB</span>
                        </span>
                      )}

                      {ep.embed_url?.dub && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10px] font-bold uppercase bg-emerald-500 text-black">
                          <Mic className="w-2.5 h-2.5" />
                          <span>DUB</span>
                        </span>
                      )}

                      {isFiller && (
                        <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold uppercase bg-amber-500/20 text-amber-500 border border-amber-500/30">
                          Filler
                        </span>
                      )}
                    </div>

                    {formattedDate && (
                      <span
                        className={`text-[10px] font-mono tabular-nums shrink-0 ${
                          isLightMode ? 'text-zinc-500' : 'text-zinc-400'
                        }`}
                      >
                        {formattedDate}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        /* Compact List Mode for Series > 20 Episodes */
        <div
          className={`space-y-1.5 ${
            isSidebar ? 'max-h-[420px] lg:max-h-[500px] xl:max-h-[540px]' : 'max-h-[400px]'
          } overflow-y-auto pr-1`}
        >
          {visibleEpisodes.map((ep) => {
            const isCurrent = currentEpisodeNumber === ep.number;
            const isFiller = showFillers && Boolean(ep.is_filler);
            const hasWatched =
              !isCurrent && lastWatchedEp !== undefined && lastWatchedEp >= ep.number;

            return (
              <button
                key={ep.id || ep.number}
                type="button"
                onClick={() => onSelectEpisode(ep.number)}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border text-left transition-all cursor-pointer active:scale-[0.99] ${
                  isCurrent
                    ? 'bg-emerald-500 border-emerald-400 text-black font-bold shadow-md shadow-emerald-500/20'
                    : isFiller
                      ? isLightMode
                        ? 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900'
                        : 'bg-[#1a1306] hover:bg-[#241a08] border-amber-500/40 text-amber-200'
                      : isLightMode
                        ? 'bg-zinc-50 hover:bg-zinc-100 border-zinc-200 text-zinc-900'
                        : 'bg-[#111111] hover:bg-zinc-900 border-zinc-800 text-zinc-200'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span
                    className={`min-w-[34px] text-center px-1.5 py-0.5 rounded font-mono text-xs font-bold tabular-nums shrink-0 ${
                      isCurrent
                        ? 'bg-black/20 text-black'
                        : isFiller
                          ? 'bg-amber-500/20 text-amber-500 dark:text-amber-400'
                          : hasWatched
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : isLightMode
                              ? 'bg-zinc-200 text-zinc-700'
                              : 'bg-zinc-800 text-zinc-300'
                    }`}
                  >
                    {ep.number}
                  </span>

                  {isCurrent && <Play className="w-3.5 h-3.5 fill-black shrink-0" />}

                  <span className="text-xs truncate">{ep.title || `Episode ${ep.number}`}</span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isFiller && (
                    <span
                      className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded uppercase ${
                        isCurrent
                          ? 'bg-black/20 text-black'
                          : 'bg-amber-500/20 text-amber-500 dark:text-amber-400 border border-amber-500/30'
                      }`}
                    >
                      Filler
                    </span>
                  )}
                  {ep.embed_url?.dub && (
                    <span
                      className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                        isCurrent
                          ? 'bg-black/20 text-black'
                          : isLightMode
                            ? 'bg-zinc-200 text-zinc-700'
                            : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      DUB
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Subtle Footer Legend when Fillers Exist */}
      {hasAnyFiller && showFillers && !isDetailedTier && (
        <div className={`mt-2.5 pt-2 border-t flex items-center justify-between text-[11px] text-zinc-500 ${isLightMode ? 'border-zinc-200' : 'border-zinc-800'}`}>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
              <span>Playing</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-500/80 inline-block" />
              <span className="text-amber-500 dark:text-amber-400/90">Filler</span>
            </span>
          </div>
          {filterQuery && (
            <span className="font-mono text-[11px] text-zinc-400">
              {visibleEpisodes.length} found
            </span>
          )}
        </div>
      )}
    </div>
  );
};
