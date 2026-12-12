import React, { useEffect, useRef, useState } from 'react';
import { AnimeItem, ContinueWatchingItem } from '../types/anime';
import { fetchRecentAnime, fetchHomeCategories, fetchSpotlightAnime, fetchAnimeArtwork, HomeCategorySection, ApiError } from '../services/animeApi';
import { getContinueWatching, deleteAllAnimeData, syncContinueWatchingAdultStatus } from '../services/storage';
import { useNavigation } from '../context/NavigationContext';
import { HeroSpotlight } from '../components/HeroSpotlight';
import { AnimeCard } from '../components/AnimeCard';
import { HorizontalAnimeRow } from '../components/HorizontalAnimeRow';
import {
  Flame,
  Sparkles,
  Clock,
  TrendingUp,
  RefreshCw,
  AlertCircle,
  AlertTriangle,
  Play,
  History,
  X,
  Swords,
  Heart,
  Skull,
} from 'lucide-react';

function formatWatchTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export const HomePage: React.FC = () => {
  const { navigate, goToWatch } = useNavigation();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isCorsError, setIsCorsError] = useState(false);
  const [animeList, setAnimeList] = useState<AnimeItem[]>([]);
  const [spotlightFeed, setSpotlightFeed] = useState<AnimeItem[]>([]);
  const [continueWatching, setContinueWatching] = useState<ContinueWatchingItem[]>(() => getContinueWatching());
  const [categorySections, setCategorySections] = useState<HomeCategorySection[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [pendingDeleteItem, setPendingDeleteItem] = useState<ContinueWatchingItem | null>(null);
  const hydratedCwIdsRef = useRef<Set<number>>(new Set());

  const refreshContinueWatching = () => {
    setContinueWatching(getContinueWatching());
  };

  useEffect(() => {
    refreshContinueWatching();
    window.addEventListener('focus', refreshContinueWatching);
    window.addEventListener('storage', refreshContinueWatching);
    return () => {
      window.removeEventListener('focus', refreshContinueWatching);
      window.removeEventListener('storage', refreshContinueWatching);
    };
  }, []);

  // Hydrate missing 18+ status for existing Continue Watching cards
  useEffect(() => {
    const missing = continueWatching.filter(
      (cw) => cw.isAdult === undefined && !hydratedCwIdsRef.current.has(cw.animeId)
    );
    if (missing.length === 0) return;

    let syncedFromFeed = false;
    const pool = [...animeList, ...spotlightFeed];
    const needNetwork: ContinueWatchingItem[] = [];

    for (const cw of missing) {
      const feedMatch = pool.find((a) => a.id === cw.animeId);
      if (feedMatch && feedMatch.is_adult !== undefined) {
        hydratedCwIdsRef.current.add(cw.animeId);
        syncContinueWatchingAdultStatus(cw.animeId, Boolean(feedMatch.is_adult));
        syncedFromFeed = true;
      } else {
        needNetwork.push(cw);
      }
    }

    if (syncedFromFeed) {
      refreshContinueWatching();
    }

    if (needNetwork.length === 0) return;
    const controller = new AbortController();

    needNetwork.forEach((cw) => {
      hydratedCwIdsRef.current.add(cw.animeId);
      fetchAnimeArtwork({
        id: cw.animeId,
        title: cw.title,
        signal: controller.signal,
      })
        .then((art) => {
          if (controller.signal.aborted || !art) return;
          syncContinueWatchingAdultStatus(cw.animeId, Boolean(art.is_adult));
          refreshContinueWatching();
        })
        .catch(() => {});
    });

    return () => controller.abort();
  }, [continueWatching, animeList, spotlightFeed]);

  // Close delete modal on Escape key
  useEffect(() => {
    if (!pendingDeleteItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingDeleteItem(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDeleteItem]);

  const handleRequestDeleteContinueWatching = (e: React.MouseEvent, item: ContinueWatchingItem) => {
    e.preventDefault();
    e.stopPropagation();
    setPendingDeleteItem(item);
  };

  const handleConfirmDeleteAllData = () => {
    if (!pendingDeleteItem) return;
    deleteAllAnimeData(pendingDeleteItem.animeId);
    setPendingDeleteItem(null);
    refreshContinueWatching();
  };

  const loadCategories = async () => {
    try {
      setCategoriesLoading(true);
      const res = await fetchHomeCategories(false);
      if (res?.sections) {
        setCategorySections(res.sections);
      }
    } catch (err) {
      console.warn('Could not load daily home categories:', err);
    } finally {
      setCategoriesLoading(false);
    }
  };

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      setIsCorsError(false);
      const [recentResult, spotlightResult] = await Promise.allSettled([
        fetchRecentAnime(1, 24),
        fetchSpotlightAnime(),
      ]);

      if (spotlightResult.status === 'fulfilled' && spotlightResult.value.length > 0) {
        setSpotlightFeed(spotlightResult.value);
      }

      if (recentResult.status === 'fulfilled') {
        setAnimeList(recentResult.value.data || []);
      } else {
        throw recentResult.reason;
      }
    } catch (err: unknown) {
      console.error('Error loading anime:', err);
      if (err instanceof ApiError) {
        setError(err.message);
        setIsCorsError(err.isCorsError);
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to connect to AniKotoAPI';
        setError(msg);
        setIsCorsError(msg.includes('fetch') || msg.includes('CORS'));
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    loadCategories();
  }, []);

  if (loading) {
    return (
      <div className="w-full">
        {/* Full-Bleed Hero Banner Skeleton */}
        <div className="w-full h-[440px] sm:h-[clamp(305px,58vh,420px)] bg-zinc-200 dark:bg-zinc-900 animate-pulse mb-4 sm:mb-5" />

        {/* Rows Skeletons */}
        <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12 pb-8 space-y-8">
          {[1, 2].map((row) => (
            <div key={row} className="space-y-3">
              <div className="w-48 h-6 bg-zinc-200 dark:bg-zinc-900 rounded animate-pulse" />
              <div className="flex flex-nowrap gap-3 overflow-hidden">
                {[...Array(7)].map((_, i) => (
                  <div
                    key={i}
                    className="w-[132px] sm:w-[152px] md:w-[164px] lg:w-[172px] shrink-0 aspect-[3/4] bg-zinc-200 dark:bg-zinc-900 rounded-xl animate-pulse"
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error || animeList.length === 0) {
    return (
      <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12 py-20 text-center">
        <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-500 dark:text-red-400">
          <AlertCircle className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-bold text-zinc-950 dark:text-white mb-2">Unable to Load Anime Catalog</h2>
        <p className="text-zinc-600 dark:text-zinc-400 text-sm max-w-md mx-auto mb-4">
          {error || 'AniKotoAPI rate limits or upstream network restrictions may be active.'}
        </p>

        {isCorsError && (
          <div className="max-w-md mx-auto mb-6 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300 text-left">
            <strong>Browser CORS Restriction Detected:</strong>
            <p className="mt-1 text-zinc-700 dark:text-zinc-300">
              The AniKotoAPI server does not send <code className="text-amber-600 dark:text-amber-200">Access-Control-Allow-Origin</code> headers to client browsers. AniStream utilizes a server proxy or custom backend endpoint to bridge requests.
            </p>
          </div>
        )}

        <div className="flex items-center justify-center gap-3">
          <button
            onClick={loadData}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-xs rounded-xl shadow-lg shadow-emerald-500/20 transition-all cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry Connection</span>
          </button>
        </div>
      </div>
    );
  }

  // Derive curated sections from real AniKotoAPI data
  const spotlightItems = spotlightFeed.length > 0 ? spotlightFeed : animeList.slice(0, 6);
  const trendingAnime = animeList.slice(0, 12);
  const popularAnime = [...animeList].sort((a, b) => Number(b.score || 0) - Number(a.score || 0)).slice(0, 12);
  const recentlyUpdated = animeList.slice(6, 18);
  const latestEpisodes = animeList.filter((a) => a.is_sub || a.is_dub).slice(0, 12);

  return (
    <div className="w-full">
      {/* 1. Full-Bleed Featured Spotlight Carousel (Desktop + Mobile edge-to-edge) */}
      {spotlightItems.length > 0 && <HeroSpotlight items={spotlightItems} />}

      <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12 pb-8">
      {/* 1.5 Continue Watching Row (Persisted in localStorage with exact episode & timestamp) */}
      {continueWatching.length > 0 && (
        <section className="mb-8 sm:mb-10">
          <div className="flex items-center justify-between mb-3 sm:mb-4">
            <div className="flex items-center gap-2.5">
              <History className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
              <h2 className="text-lg sm:text-xl font-bold text-zinc-950 dark:text-white tracking-tight">Continue Watching</h2>
            </div>
            <span className="text-xs text-zinc-500">Resume right where you left off</span>
          </div>

          <HorizontalAnimeRow ariaLabel="Continue Watching">
            {continueWatching.slice(0, 12).map((item) => {
              const progressPct =
                item.duration > 0
                  ? Math.min(100, Math.max(4, Math.round((item.currentTime / item.duration) * 100)))
                  : item.currentTime >= 3
                    ? 18
                    : 5;

              return (
                <div
                  key={`cw-${item.animeId}`}
                  onClick={() => goToWatch(item.animeId, item.episodeNumber, { fromContinueWatching: true })}
                  className="group relative flex flex-col w-[132px] sm:w-[152px] md:w-[164px] lg:w-[172px] shrink-0 snap-start bg-white dark:bg-[#09090b] rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800/90 hover:border-emerald-500/60 transition-all duration-200 cursor-pointer hover:-translate-y-1 hover:shadow-xl hover:shadow-emerald-950/15 dark:hover:shadow-emerald-950/25"
                >
                  {/* Poster Thumbnail */}
                  <div className="relative aspect-[3/4] w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950">
                    <img
                      src={item.poster}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 ease-out"
                      loading="lazy"
                    />

                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent" />

                    {/* Top Episode / 18+ Badges & Remove Button */}
                    <div className="absolute top-2.5 left-2.5 right-2.5 z-20 flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500 text-black font-mono font-bold text-[11px] shadow-sm shrink-0">
                          EP {item.episodeNumber}
                        </span>
                        {item.isAdult && (
                          <span
                            title="18+ Mature / Ecchi Content"
                            className="px-1.5 py-0.5 rounded-md bg-red-600/95 text-white border border-red-300/40 font-mono font-extrabold text-[10px] leading-tight shadow-md shrink-0"
                          >
                            18+
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => handleRequestDeleteContinueWatching(e, item)}
                        aria-label={`Delete saved data for ${item.title}`}
                        title="Remove & delete anime data"
                        className="p-1.5 rounded-lg bg-black/70 hover:bg-red-500/90 text-slate-200 hover:text-white backdrop-blur-md transition-colors cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Center Resume Play Icon */}
                    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center opacity-85 group-hover:opacity-100 transition-opacity">
                      <div className="w-11 h-11 rounded-full bg-emerald-500/95 text-black flex items-center justify-center shadow-lg shadow-emerald-500/40 group-hover:scale-110 transition-transform">
                        <Play className="w-5 h-5 fill-black ml-0.5" />
                      </div>
                    </div>

                    {/* Exact Saved Timestamp */}
                    <div className="pointer-events-none absolute bottom-3 left-2.5 right-2.5 z-10 flex items-center justify-between text-[11px] font-mono text-white tabular-nums">
                      <span>
                        {item.currentTime >= 3 ? formatWatchTime(item.currentTime) : 'Start'}
                      </span>
                      {item.duration > 0 && (
                        <span className="text-zinc-300">{formatWatchTime(item.duration)}</span>
                      )}
                    </div>

                    {/* Progress Bar */}
                    <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-10 h-1 bg-zinc-800/90">
                      <div
                        className="h-full bg-emerald-400 transition-all duration-300"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Title & Resume Label */}
                  <div className="p-3 flex flex-col gap-1">
                    <h3
                      className="text-sm font-semibold text-zinc-950 dark:text-white group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors line-clamp-1 leading-snug"
                      title={item.title}
                    >
                      {item.title}
                    </h3>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 truncate">
                      {item.currentTime >= 3
                        ? `Resume at ${formatWatchTime(item.currentTime)}`
                        : item.episodeTitle || `Episode ${item.episodeNumber}`}
                    </p>
                  </div>
                </div>
              );
            })}
          </HorizontalAnimeRow>
        </section>
      )}

      {/* 2. Trending Now Row */}
      <section className="mb-8 sm:mb-10">
        <div className="flex items-center justify-between mb-3 sm:mb-4">
          <div className="flex items-center gap-2.5">
            <Flame className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
            <h2 className="text-lg sm:text-xl font-bold text-zinc-950 dark:text-white tracking-tight">Trending Now</h2>
          </div>
          <span className="text-xs text-zinc-500">Live community favorites</span>
        </div>

        <HorizontalAnimeRow ariaLabel="Trending Now">
          {trendingAnime.map((anime) => (
            <div key={`trend-${anime.id}`} className="w-[132px] sm:w-[152px] md:w-[164px] lg:w-[172px] shrink-0 snap-start flex">
              <div className="w-full flex">
                <AnimeCard anime={anime} />
              </div>
            </div>
          ))}
        </HorizontalAnimeRow>
      </section>

      {/* 3. Popular Anime Row */}
      <section className="mb-8 sm:mb-10">
        <div className="flex items-center justify-between mb-3 sm:mb-4">
          <div className="flex items-center gap-2.5">
            <TrendingUp className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
            <h2 className="text-lg sm:text-xl font-bold text-zinc-950 dark:text-white tracking-tight">Top Rated & Popular</h2>
          </div>
          <span className="text-xs text-zinc-500">Highest rated releases</span>
        </div>

        <HorizontalAnimeRow ariaLabel="Top Rated and Popular">
          {popularAnime.map((anime) => (
            <div key={`pop-${anime.id}`} className="w-[132px] sm:w-[152px] md:w-[164px] lg:w-[172px] shrink-0 snap-start flex">
              <div className="w-full flex">
                <AnimeCard anime={anime} />
              </div>
            </div>
          ))}
        </HorizontalAnimeRow>
      </section>

      {/* 4. Recently Updated */}
      <section className="mb-8 sm:mb-10">
        <div className="flex items-center justify-between mb-3 sm:mb-4">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
            <h2 className="text-lg sm:text-xl font-bold text-zinc-950 dark:text-white tracking-tight">Recently Updated</h2>
          </div>
          <span className="text-xs text-zinc-500">Fresh AniKoto catalog</span>
        </div>

        <HorizontalAnimeRow ariaLabel="Recently Updated">
          {recentlyUpdated.map((anime) => (
            <div key={`recent-${anime.id}`} className="w-[132px] sm:w-[152px] md:w-[164px] lg:w-[172px] shrink-0 snap-start flex">
              <div className="w-full flex">
                <AnimeCard anime={anime} />
              </div>
            </div>
          ))}
        </HorizontalAnimeRow>
      </section>

      {/* 5. Latest Episodes */}
      {latestEpisodes.length > 0 && (
        <section className="mb-8 sm:mb-10">
          <div className="flex items-center justify-between mb-3 sm:mb-4">
            <div className="flex items-center gap-2.5">
              <Clock className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
              <h2 className="text-lg sm:text-xl font-bold text-zinc-950 dark:text-white tracking-tight">Latest Episodes</h2>
            </div>
            <span className="text-xs text-zinc-500">Newly broadcast</span>
          </div>

          <HorizontalAnimeRow ariaLabel="Latest Episodes">
            {latestEpisodes.map((anime) => (
              <div key={`ep-${anime.id}`} className="w-[132px] sm:w-[152px] md:w-[164px] lg:w-[172px] shrink-0 snap-start flex">
                <div className="w-full flex">
                  <AnimeCard anime={anime} />
                </div>
              </div>
            ))}
          </HorizontalAnimeRow>
        </section>
      )}

      {/* 6. Daily 24h Randomized Category Discovery Sections (Action, Romance, Horror, & more) */}
      <div>

        {categoriesLoading && categorySections.length === 0 ? (
          <div className="space-y-8">
            {[1, 2, 3].map((row) => (
              <div key={`cat-skel-${row}`} className="space-y-3">
                <div className="w-52 h-6 bg-zinc-200 dark:bg-zinc-900 rounded animate-pulse" />
                <div className="flex flex-nowrap gap-3 overflow-hidden">
                  {[...Array(7)].map((_, i) => (
                    <div
                      key={i}
                      className="w-[132px] sm:w-[152px] md:w-[164px] lg:w-[172px] shrink-0 aspect-[3/4] bg-zinc-200 dark:bg-zinc-900 rounded-xl animate-pulse"
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          categorySections.map((section) => {
            const gLower = section.genre.toLowerCase();
            const CategoryIcon =
              gLower.includes('action')
                ? Swords
                : gLower.includes('romance')
                  ? Heart
                  : gLower.includes('horror')
                    ? Skull
                    : Sparkles;

            return (
              <section key={`cat-${section.genre}`} className="mb-8 sm:mb-10">
                <div className="flex items-center justify-between gap-3 mb-3 sm:mb-4">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <CategoryIcon className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
                      <h3 className="text-lg sm:text-xl font-bold text-zinc-950 dark:text-white tracking-tight">
                        {section.label}
                      </h3>
                    </div>
                    <p className="text-xs text-zinc-500 mt-0.5">{section.subtitle}</p>
                  </div>
                </div>

                <HorizontalAnimeRow ariaLabel={section.label}>
                  {section.items.map((anime) => (
                    <div
                      key={`cat-${section.genre}-${anime.id}`}
                      className="w-[132px] sm:w-[152px] md:w-[164px] lg:w-[172px] shrink-0 snap-start flex"
                    >
                      <div className="w-full flex">
                        <AnimeCard anime={anime} />
                      </div>
                    </div>
                  ))}
                </HorizontalAnimeRow>
              </section>
            );
          })
        )}
      </div>

      {/* Delete All Anime Data Confirmation Modal */}
      {pendingDeleteItem && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPendingDeleteItem(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-anime-data-title"
        >
          <div
            className="w-full max-w-md bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-500 dark:text-red-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 id="delete-anime-data-title" className="text-base font-bold text-zinc-950 dark:text-white leading-snug">
                  Delete All Data for This Anime?
                </h3>
                <p className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold mt-0.5 truncate" title={pendingDeleteItem.title}>
                  {pendingDeleteItem.title}
                </p>
              </div>
            </div>

            <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
              This will permanently delete all saved data for this anime, including Continue Watching progress, resume timestamps, watch history, and bookmarks. This action cannot be undone.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPendingDeleteItem(null)}
                className="px-4 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200 font-semibold text-xs border border-zinc-300 dark:border-zinc-700 transition-colors cursor-pointer"
              >
                Keep Data
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteAllData}
                className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs shadow-lg shadow-red-600/25 transition-colors cursor-pointer"
              >
                Delete All Data
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
};
