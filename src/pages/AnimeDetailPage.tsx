import React, { useEffect, useState } from 'react';
import { useNavigation } from '../context/NavigationContext';
import { AnimeSeriesDetail, AnimeItem, AnimeSeasonEntry } from '../types/anime';
import { fetchSeriesDetail, fetchRecentAnime, fetchAnimeSeasons, fetchAnimeArtwork } from '../services/animeApi';
import {
  isAnimeBookmarked,
  toggleBookmark,
  getWatchHistory,
  syncBookmarkAdultStatus,
  syncContinueWatchingAdultStatus,
} from '../services/storage';
import { SeasonSelector } from '../components/SeasonSelector';
import { EpisodeGrid } from '../components/EpisodeGrid';
import { AnimeCard } from '../components/AnimeCard';
import { AdultAgeGateModal } from '../components/AdultAgeGateModal';
import { Play, Star, Bookmark as BookmarkIcon, Check, ArrowLeft, RefreshCw } from 'lucide-react';

interface AnimeDetailPageProps {
  seriesId: string | number;
}

export const AnimeDetailPage: React.FC<AnimeDetailPageProps> = ({ seriesId }) => {
  const { navigate, goBack, goToWatch, goToAnime, isAdultConfirmed, confirmAdultGate } = useNavigation();
  const [data, setData] = useState<AnimeSeriesDetail | null>(null);
  const [seasons, setSeasons] = useState<AnimeSeasonEntry[]>([]);
  const [related, setRelated] = useState<AnimeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bookmarked, setBookmarked] = useState(false);
  const [ageConfirmed, setAgeConfirmed] = useState<boolean>(() => isAdultConfirmed(seriesId));

  const watchHistory = getWatchHistory();
  const lastWatchedEp = data ? watchHistory[data.anime.id]?.episodeNumber : undefined;

  useEffect(() => {
    let isCancelled = false;
    setAgeConfirmed(isAdultConfirmed(seriesId));

    const load = async () => {
      setLoading(true);
      setError(null);
      setSeasons([]);
      try {
        const detail = await fetchSeriesDetail(seriesId);
        if (!isCancelled) {
          setData(detail);
          setBookmarked(isAnimeBookmarked(detail.anime.id));
          if (detail.anime.is_adult) {
            syncBookmarkAdultStatus(detail.anime.id, true);
            syncContinueWatchingAdultStatus(detail.anime.id, true);
          }
        }

        // Hydrate real-time HD artwork, logo, clean name, and adult rating
        fetchAnimeArtwork({
          id: detail.anime.id,
          title: detail.anime.title,
          alternative: detail.anime.alternative,
          aniId: detail.anime.ani_id,
          malId: detail.anime.mal_id,
          year: detail.anime.year,
        })
          .then((art) => {
            if (!isCancelled && art) {
              const verifiedAdult = Boolean(detail.anime.is_adult) || Boolean(art.is_adult);
              syncBookmarkAdultStatus(detail.anime.id, verifiedAdult);
              syncContinueWatchingAdultStatus(detail.anime.id, verifiedAdult);
              setData((prev) => {
                if (!prev || prev.anime.id !== detail.anime.id) return prev;
                return {
                  ...prev,
                  anime: {
                    ...prev.anime,
                    ani_id: art.ani_id || prev.anime.ani_id,
                    mal_id: art.mal_id || prev.anime.mal_id,
                    clean_title: art.clean_title || prev.anime.clean_title,
                    clear_logo: art.clear_logo || prev.anime.clear_logo,
                    background_image: art.background_image || prev.anime.background_image,
                    poster: art.poster || prev.anime.poster,
                    is_adult: Boolean(prev.anime.is_adult) || Boolean(art.is_adult),
                    terms_by_type: {
                      ...prev.anime.terms_by_type,
                      genre:
                        prev.anime.terms_by_type?.genre?.length
                          ? prev.anime.terms_by_type.genre
                          : art.genres || [],
                    },
                  },
                };
              });
            }
          })
          .catch(() => {});

        // Fetch franchise seasons and recent anime in parallel
        const [recentsRes, seasonsRes] = await Promise.allSettled([
          fetchRecentAnime(1, 12),
          fetchAnimeSeasons({
            animeId: detail.anime.id,
            title: detail.anime.title,
            alternative: detail.anime.alternative,
            aniId: detail.anime.ani_id,
            malId: detail.anime.mal_id,
            year: detail.anime.year,
          }),
        ]);
        if (!isCancelled) {
          if (recentsRes.status === 'fulfilled') {
            setRelated(recentsRes.value.data.filter((a) => a.id !== Number(seriesId)).slice(0, 6));
          }
          if (seasonsRes.status === 'fulfilled') {
            setSeasons(seasonsRes.value);
          }
        }
      } catch (err: unknown) {
        if (!isCancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load anime details');
        }
      } finally {
        if (!isCancelled) setLoading(false);
      }
    };

    load();
    return () => {
      isCancelled = true;
    };
  }, [seriesId]);

  if (loading) {
    return (
      <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12 py-8 animate-pulse space-y-6">
        <div className="w-32 h-6 bg-zinc-200 dark:bg-zinc-900 rounded" />
        <div className="w-full h-80 bg-zinc-200 dark:bg-zinc-900 rounded-2xl" />
        <div className="w-full h-48 bg-zinc-200 dark:bg-zinc-900 rounded-xl" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12 py-20 text-center">
        <h2 className="text-xl font-bold text-zinc-950 dark:text-white mb-2">Anime Not Found</h2>
        <p className="text-zinc-600 dark:text-zinc-400 text-sm mb-6">{error || 'This series could not be retrieved from the database.'}</p>
        <div className="flex justify-center gap-3">
          <button
            onClick={() => navigate('/home')}
            className="px-4 py-2 bg-zinc-200 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 text-xs font-semibold rounded-lg hover:bg-zinc-300 dark:hover:bg-zinc-800 cursor-pointer"
          >
            Back to Home
          </button>
          <button
            onClick={() => window.location.reload()}
            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-500 text-black text-xs font-bold rounded-lg hover:bg-emerald-400 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  const { anime, episodes } = data;
  const genres = anime.terms_by_type?.genre || [];
  const backdrop = anime.background_image || anime.poster;
  const isAgeBlocked = Boolean(anime.is_adult) && !ageConfirmed;

  const handleBookmarkToggle = () => {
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
  };

  const startEp = lastWatchedEp || 1;

  return (
    <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12 py-6 relative">
      {isAgeBlocked && (
        <AdultAgeGateModal
          title={anime.clean_title || anime.title}
          onConfirmYes={() => {
            confirmAdultGate(seriesId);
            confirmAdultGate(anime.id);
            setAgeConfirmed(true);
          }}
          onDeclineNo={goBack}
        />
      )}

      <div className={isAgeBlocked ? 'blur-lg pointer-events-none select-none opacity-35' : ''}>
        {/* Back button */}
        <button
          onClick={() => navigate('/home')}
          className="inline-flex items-center gap-2 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white mb-6 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Home</span>
        </button>

        {/* Hero Header with Poster & Metadata */}
        <div className="hero-dark-surface relative rounded-2xl overflow-hidden bg-black border border-zinc-200 dark:border-zinc-800/90 mb-10 text-zinc-100">
          {/* Backdrop Graphic */}
          <div className="absolute inset-0 z-0">
            <img
              src={backdrop}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center opacity-30"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black via-black/80 to-transparent" />
          </div>

          {/* Details Grid */}
          <div className="relative z-10 p-6 sm:p-8 lg:p-10 flex flex-col md:flex-row gap-8 items-start">
            {/* Poster Card */}
            <div className="relative w-44 sm:w-56 shrink-0 rounded-xl overflow-hidden shadow-2xl border border-zinc-700/60 aspect-[3/4] bg-zinc-950 mx-auto md:mx-0">
              {anime.is_adult && (
                <span className="absolute top-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md bg-red-600/95 text-white border border-red-300/40 font-mono font-extrabold text-xs shadow-md">
                  18+
                </span>
              )}
              <img
                src={anime.poster}
                alt={anime.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>

            {/* Info Column */}
            <div className="flex-1 flex flex-col justify-between">
              <div>
                {/* Unboxed Metadata row */}
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-emerald-400 mb-2">
                  {anime.is_adult && (
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-red-600 text-white font-mono font-extrabold text-[11px]">
                      18+
                    </span>
                  )}
                  {anime.score && (
                    <span className="flex items-center gap-1 font-mono tabular-nums text-emerald-300">
                      <Star className="w-3.5 h-3.5 fill-emerald-300" />
                      {anime.score}
                    </span>
                  )}
                  {anime.year && (
                    <>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className="text-slate-300 tabular-nums">{anime.year}</span>
                    </>
                  )}
                  {anime.status && (
                    <>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className="text-slate-300">{anime.status}</span>
                    </>
                  )}
                  {anime.rating && (
                    <>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className="text-slate-400">{anime.rating}</span>
                    </>
                  )}
                </div>

                {/* ClearLogo paired with clean title when available */}
                {anime.clear_logo && (
                  <div className="mb-2">
                    <img
                      src={anime.clear_logo}
                      alt={`${anime.clean_title || anime.title} logo`}
                      referrerPolicy="no-referrer"
                      className="max-h-16 sm:max-h-20 w-auto max-w-[260px] object-contain drop-shadow-[0_4px_14px_rgba(0,0,0,0.85)]"
                    />
                  </div>
                )}

                {/* Title */}
                <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-white tracking-tight mb-2 [text-wrap:balance]">
                  {anime.clean_title || anime.title}
                </h1>

                {/* Native / Alternate titles */}
                {(anime.native || anime.titles) && (
                  <p className="text-xs text-slate-400 mb-4 line-clamp-1">
                    {anime.native && <span className="mr-3">{anime.native}</span>}
                    {anime.titles && <span className="text-slate-500">({anime.titles})</span>}
                  </p>
                )}

                {/* Genres unboxed with · separators */}
                {genres.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mb-5">
                    <span className="text-slate-500">Genres:</span>
                    {genres.map((g, idx) => (
                      <span key={g} className="text-slate-300 font-medium">
                        {g}
                        {idx < genres.length - 1 && <span className="ml-2 text-slate-600">·</span>}
                      </span>
                    ))}
                  </div>
                )}

                {/* Synopsis */}
                <p className="text-slate-300 text-sm leading-relaxed mb-6 line-clamp-4 max-w-3xl">
                  {anime.description || 'No detailed synopsis provided for this anime series.'}
                </p>
              </div>

              {/* CTAs */}
              <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-slate-800/80">
                <button
                  onClick={() => goToWatch(anime.id, startEp)}
                  className="flex items-center gap-2 px-6 py-3 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-sm rounded-xl shadow-lg shadow-emerald-500/25 transition-all active:scale-95 cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-black" />
                  <span>{lastWatchedEp ? `Continue Ep ${lastWatchedEp}` : 'Watch Episode 1'}</span>
                </button>

                <button
                  onClick={handleBookmarkToggle}
                  className={`flex items-center gap-2 px-4 py-3 rounded-xl font-semibold text-sm border backdrop-blur-md transition-all active:scale-95 cursor-pointer ${
                    bookmarked
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-black/50 border-slate-700 text-slate-200 hover:text-white hover:bg-black/80'
                  }`}
                >
                  {bookmarked ? <Check className="w-4 h-4 text-emerald-400" /> : <BookmarkIcon className="w-4 h-4" />}
                  <span>{bookmarked ? 'Bookmarked' : 'Add to Bookmarks'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Seasons & Episodes Section */}
        <section className="mb-14 space-y-4">
          <SeasonSelector
            seasons={seasons}
            onSelectSeason={(id) => goToAnime(id)}
          />
          <EpisodeGrid
            episodes={episodes}
            animeId={anime.id}
            currentEpisodeNumber={lastWatchedEp}
            onSelectEpisode={(num) => goToWatch(anime.id, num)}
          />
        </section>

        {/* Discover More Anime */}
        {related.length > 0 && (
          <section>
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-bold text-zinc-950 dark:text-white tracking-tight">Discover More Anime</h2>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5 sm:gap-4">
              {related.map((item) => (
                <AnimeCard key={`rel-${item.id}`} anime={item} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
