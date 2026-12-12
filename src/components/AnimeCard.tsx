import React, { useState, useEffect } from 'react';
import { AnimeItem } from '../types/anime';
import { useNavigation } from '../context/NavigationContext';
import { Star, Play, Bookmark as BookmarkIcon, Check } from 'lucide-react';
import { isAnimeBookmarked, toggleBookmark } from '../services/storage';
import { HighlightMatch } from '../utils/searchHelpers';

interface AnimeCardProps {
  anime: AnimeItem;
  onBookmarkChange?: () => void;
  highlightQuery?: string;
}

export const AnimeCard: React.FC<AnimeCardProps> = ({ anime, onBookmarkChange, highlightQuery }) => {
  const { goToAnime, goToWatch } = useNavigation();
  const [imgError, setImgError] = useState(false);
  const [bookmarked, setBookmarked] = useState(() => isAnimeBookmarked(anime.id));

  useEffect(() => {
    const sync = () => setBookmarked(isAnimeBookmarked(anime.id));
    sync();
    window.addEventListener('anistream-bookmarks-changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('anistream-bookmarks-changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, [anime.id]);

  const handleBookmarkClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const newState = toggleBookmark({
      animeId: anime.id,
      title: anime.title,
      poster: anime.poster,
      score: anime.score,
      totalEpisodes: anime.episodes,
      status: 'watching',
      isAdult: Boolean(anime.is_adult),
    });
    setBookmarked(newState);
    onBookmarkChange?.();
  };

  const handlePlayClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    goToWatch(anime.id, 1);
  };

  const genres = anime.terms_by_type?.genre?.slice(0, 2) || [];
  const episodesCount = anime.episodes || anime.is_sub || anime.is_dub;

  return (
    <div
      onClick={() => goToAnime(anime.id)}
      className="anime-card-surface group relative flex flex-col bg-white dark:bg-[#09090b] rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800/90 hover:border-emerald-500 dark:hover:border-emerald-500/60 transition-all duration-200 cursor-pointer hover:-translate-y-1 hover:shadow-xl hover:shadow-black/10 dark:hover:shadow-emerald-950/20"
    >
      {/* Poster Image Container */}
      <div className="poster-dark-surface relative aspect-[3/4] w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950">
        {!imgError && anime.poster ? (
          <img
            src={anime.poster}
            alt={anime.title}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 ease-out"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-zinc-100 dark:bg-zinc-950 p-4 text-center">
            <span className="text-emerald-500 dark:text-emerald-400 font-bold text-lg mb-1">AniStream</span>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 line-clamp-2">{anime.title}</span>
          </div>
        )}

        {/* Scrim Overlay */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent opacity-80 group-hover:opacity-90 transition-opacity" />

        {/* Top-Left 18+ Indicator from Server API */}
        {anime.is_adult && (
          <div
            title="18+ Mature / Ecchi Content"
            className="pointer-events-none absolute top-2.5 left-2.5 z-10 inline-flex items-center px-1.5 py-0.5 rounded-md bg-red-600/95 text-white border border-red-300/40 font-mono font-extrabold text-[10px] leading-tight shadow-md"
          >
            18+
          </div>
        )}

        {/* Top Floating Actions (Bookmark & Direct Play) */}
        <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5 opacity-95 group-hover:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={handleBookmarkClick}
            aria-label={bookmarked ? 'Remove bookmark' : 'Add to bookmarks'}
            className={`p-2 rounded-lg backdrop-blur-md transition-all cursor-pointer ${
              bookmarked
                ? 'bg-emerald-500 text-black shadow-md shadow-emerald-500/30'
                : 'bg-black/65 text-zinc-200 hover:bg-black/90 hover:text-white'
            }`}
          >
            {bookmarked ? <Check className="w-3.5 h-3.5" /> : <BookmarkIcon className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Hover Center Play Button */}
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200">
          <button
            type="button"
            onClick={handlePlayClick}
            aria-label={`Watch ${anime.title} episode 1`}
            className="pointer-events-auto w-12 h-12 rounded-full bg-emerald-500 text-black flex items-center justify-center shadow-lg shadow-emerald-500/40 hover:scale-110 active:scale-95 transition-transform cursor-pointer"
          >
            <Play className="w-5 h-5 fill-black ml-0.5" />
          </button>
        </div>

        {/* Bottom Poster Info (Score + Sub/Dub) */}
        <div className="pointer-events-none absolute bottom-2.5 left-2.5 right-2.5 z-10 flex items-center justify-between text-xs font-semibold text-white">
          {anime.score && Number(anime.score) > 0 ? (
            <div className="flex items-center gap-1 text-emerald-400 font-mono tabular-nums">
              <Star className="w-3.5 h-3.5 fill-emerald-400" />
              <span>{anime.score}</span>
            </div>
          ) : (
            <span className="text-zinc-400 font-normal">TBA</span>
          )}

          {episodesCount && (
            <span className="text-zinc-200 font-mono text-[11px] tabular-nums">
              EP {episodesCount}
            </span>
          )}
        </div>
      </div>

      {/* Content Details */}
      <div className="p-3.5 flex flex-col flex-1 justify-between gap-1.5">
        <h3
          className="text-sm font-semibold text-zinc-950 dark:text-white group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors line-clamp-1 leading-snug"
          title={anime.title}
        >
          <HighlightMatch text={anime.title} query={highlightQuery} />
        </h3>

        {/* Unboxed Metadata with · separator */}
        <div className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
          {anime.year && (
            <>
              <span className="tabular-nums">{anime.year}</span>
              <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-600">·</span>
            </>
          )}
          <span className="truncate">{anime.status || 'Series'}</span>
          {genres.length > 0 && (
            <>
              <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-600">·</span>
              <span className="text-zinc-500 dark:text-zinc-400 truncate">
                <HighlightMatch text={genres.join(', ')} query={highlightQuery} />
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
