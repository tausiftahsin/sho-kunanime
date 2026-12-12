import React, { useEffect, useRef, useState } from 'react';
import { useNavigation } from '../context/NavigationContext';
import { searchAnimeCatalog } from '../services/animeApi';
import { AnimeItem } from '../types/anime';
import {
  Play,
  Search,
  SlidersHorizontal,
  Compass,
  Flame,
  Clock,
  Bookmark,
  Star,
  ArrowRight,
  X,
} from 'lucide-react';

const SUGGESTED_TITLES = [
  'One Piece',
  'Solo Leveling',
  'Jujutsu Kaisen',
  'Oshi No Ko',
  'Mashle',
];

const QUICK_FILTER_GENRES = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Fantasy',
  'Horror',
  'Romance',
  'Sci-Fi',
];

export const LandingPage: React.FC = () => {
  const { navigate, goToWatch, goToAnime, goToSearch } = useNavigation();
  const [query, setQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [liveResults, setLiveResults] = useState<AnimeItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [bgError, setBgError] = useState(false);

  const searchBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (!searchBoxRef.current?.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q || !dropdownOpen) {
      if (!q) {
        setLiveResults([]);
        setSearching(false);
      }
      return;
    }

    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(() => {
      searchAnimeCatalog({ keyword: q, page: 1 }, undefined, undefined, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setLiveResults((res.data || []).slice(0, 6));
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!controller.signal.aborted) {
            setSearching(false);
          }
        });
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, dropdownOpen]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) {
      navigate('/home');
      return;
    }
    setDropdownOpen(false);
    goToSearch(q);
  };

  return (
    <div className="relative min-h-screen w-full bg-black text-white flex flex-col justify-between overflow-x-hidden select-none">
      {/* Full-bleed uploaded hero artwork */}
      <div className="absolute inset-0 z-0 overflow-hidden bg-gradient-to-b from-emerald-950 via-zinc-950 to-black">
        {!bgError && (
          <img
            src="/assets/aistudio/Gemini_Generated_Image_c64bsdc64bsdc64b_5f134650.jpeg"
            alt="AniStream scenic samurai lake landscape"
            className="w-full h-full object-cover object-[50%_22%] sm:object-center pointer-events-none"
            onError={() => setBgError(true)}
          />
        )}
        {/* Contrast scrim preserving An!Stream artwork at upper-center while keeping lower controls crisp */}
        <div className="absolute inset-0 bg-gradient-to-b from-black/15 via-black/45 via-[48%] to-black/95" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(0,0,0,0.22)_0%,rgba(0,0,0,0.72)_100%)]" />
      </div>

      {/* Minimal top-right entry shortcuts */}
      <header className="relative z-20 w-full px-4 sm:px-8 pt-4 sm:pt-5 flex items-center justify-end gap-4 sm:gap-6 text-xs sm:text-sm font-medium">
        <button
          type="button"
          onClick={() => navigate('/home')}
          className="text-zinc-200 hover:text-emerald-400 transition-colors cursor-pointer whitespace-nowrap shrink-0 py-1.5"
        >
          Home
        </button>
        <button
          type="button"
          onClick={() => navigate('/bookmarks')}
          className="text-zinc-200 hover:text-emerald-400 transition-colors cursor-pointer whitespace-nowrap shrink-0 py-1.5"
        >
          Bookmarks
        </button>
      </header>

      {/* Center-lower hero action console positioned cleanly below the An!Stream logo in the artwork */}
      <main className="relative z-20 flex-1 w-full flex flex-col items-center justify-center px-4 sm:px-6 pt-[18vh] sm:pt-[22vh] pb-10">
        <div className="w-full max-w-2xl flex flex-col items-center text-center">
          {bgError && (
            <div className="mb-3 text-4xl sm:text-5xl font-extrabold tracking-tight text-white">
              An!<span className="text-emerald-400">Stream</span>
            </div>
          )}

          <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white [text-wrap:balance] drop-shadow-[0_4px_20px_rgba(0,0,0,0.95)] mb-5 sm:mb-6">
            Watch Free Anime Online
          </h1>

          {/* Wide Search Bar + Filter Button */}
          <div ref={searchBoxRef} className="relative w-full mb-3.5">
            <form
              onSubmit={handleSubmit}
              className="flex items-center w-full rounded-xl bg-black/75 border border-white/15 focus-within:border-emerald-400/80 backdrop-blur-md p-1.5 shadow-2xl transition-colors"
            >
              <Search className="w-4 h-4 sm:w-5 sm:h-5 text-zinc-400 ml-2.5 sm:ml-3 shrink-0 pointer-events-none" />
              <input
                type="text"
                value={query}
                onFocus={() => {
                  if (query.trim()) setDropdownOpen(true);
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  setQuery(val);
                  setDropdownOpen(val.trim().length > 0);
                }}
                placeholder="Search anime"
                aria-label="Search anime"
                className="flex-1 min-w-0 bg-transparent px-3 py-2 sm:py-2.5 text-sm sm:text-base text-white placeholder:text-zinc-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setLiveResults([]);
                    setDropdownOpen(false);
                  }}
                  aria-label="Clear search"
                  className="p-2 text-zinc-400 hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setFilterOpen((prev) => !prev)}
                aria-expanded={filterOpen}
                className={`min-h-[40px] px-3.5 sm:px-4 py-2 rounded-lg font-bold text-xs sm:text-sm inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  filterOpen
                    ? 'bg-emerald-400 text-black'
                    : 'bg-emerald-500 hover:bg-emerald-400 text-black shadow-md shadow-emerald-500/20'
                }`}
              >
                <span>Filter</span>
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </form>

            {/* Live Search Dropdown */}
            {dropdownOpen && query.trim().length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-2 rounded-xl bg-[#09090b]/95 border border-zinc-800 backdrop-blur-md shadow-2xl overflow-hidden z-40 text-left">
                {liveResults.length > 0 ? (
                  <div className="p-1.5 divide-y divide-zinc-800/70 max-h-72 overflow-y-auto">
                    {liveResults.map((item) => (
                      <div
                        key={`land-q-${item.id}`}
                        className="flex items-center justify-between gap-2 p-2 rounded-lg hover:bg-zinc-900 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setDropdownOpen(false);
                            goToWatch(item.id, 1);
                          }}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <img
                            src={item.poster}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="w-9 h-12 object-cover rounded shrink-0 bg-zinc-950"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs sm:text-sm font-semibold text-white truncate">
                              {item.clean_title || item.title}
                            </p>
                            <div className="flex items-center gap-2 text-[11px] text-zinc-400 mt-0.5">
                              {item.score && Number(item.score) > 0 && (
                                <span className="inline-flex items-center gap-0.5 text-emerald-400 font-mono tabular-nums">
                                  <Star className="w-3 h-3 fill-emerald-400" />
                                  {item.score}
                                </span>
                              )}
                              {item.year && <span className="tabular-nums">{item.year}</span>}
                              {item.episodes && <span className="tabular-nums">{item.episodes} Ep</span>}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDropdownOpen(false);
                            goToAnime(item.id);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] font-semibold text-zinc-200 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Details
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="px-4 py-3 text-xs text-zinc-400 text-center">
                    {searching ? 'Searching catalog...' : 'Press Enter to search full catalog'}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setDropdownOpen(false);
                    goToSearch(query);
                  }}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-emerald-400 hover:bg-emerald-500/10 border-t border-zinc-800 transition-colors cursor-pointer"
                >
                  <span className="truncate">View all results for &ldquo;{query.trim()}&rdquo;</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0 ml-2" />
                </button>
              </div>
            )}

            {/* Quick Genre Filter Drawer when Filter button is toggled */}
            {filterOpen && (
              <div className="mt-2 p-3 rounded-xl bg-black/85 border border-white/15 backdrop-blur-md text-left shadow-xl">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-zinc-300">Quick Genre Filters</span>
                  <button
                    type="button"
                    onClick={() => navigate('/home')}
                    className="text-xs font-semibold text-emerald-400 hover:underline cursor-pointer"
                  >
                    Open Full Catalog
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_FILTER_GENRES.map((genre) => (
                    <button
                      key={genre}
                      type="button"
                      onClick={() => goToSearch(genre)}
                      className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-emerald-500 text-zinc-200 hover:text-black border border-zinc-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {genre}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Unboxed Suggestions Line */}
          <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs text-zinc-300/90 mb-6 px-2">
            <span className="text-zinc-400 font-medium">Suggestion:</span>
            {SUGGESTED_TITLES.map((title, idx) => (
              <React.Fragment key={title}>
                <button
                  type="button"
                  onClick={() => goToSearch(title)}
                  className="hover:text-emerald-400 hover:underline underline-offset-4 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {title}
                </button>
                {idx < SUGGESTED_TITLES.length - 1 && (
                  <span aria-hidden="true" className="text-zinc-600">
                    ·
                  </span>
                )}
              </React.Fragment>
            ))}
          </div>

          {/* Action Buttons Row (Clicking takes user directly to /home or /bookmarks) */}
          <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3 w-full">
            <button
              type="button"
              onClick={() => navigate('/home')}
              className="min-h-[44px] px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-sm inline-flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/25 transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="w-4 h-4 fill-black shrink-0" />
              <span>Watch now</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/home')}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-black/70 hover:bg-zinc-900 text-white border border-white/15 hover:border-emerald-400/50 backdrop-blur-md font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Compass className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Browse Home</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/home')}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-black/70 hover:bg-zinc-900 text-white border border-white/15 hover:border-emerald-400/50 backdrop-blur-md font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Flame className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Trending</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/home')}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-black/70 hover:bg-zinc-900 text-white border border-white/15 hover:border-emerald-400/50 backdrop-blur-md font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Clock className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Latest</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/bookmarks')}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-black/70 hover:bg-zinc-900 text-white border border-white/15 hover:border-emerald-400/50 backdrop-blur-md font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Bookmark className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Bookmarks</span>
            </button>
          </div>
        </div>
      </main>

      {/* Quiet Footer */}
      <footer className="relative z-20 w-full px-4 sm:px-8 pb-5 pt-2 text-center text-xs text-zinc-400/90">
        <p>
          © {new Date().getFullYear()} AniStream · credit:{' '}
          <span className="text-zinc-200 font-semibold">ｲ丂ひ乃ﾑズﾉ</span> and{' '}
          <span className="text-zinc-200 font-semibold">Sho-Kun</span>
        </p>
      </footer>
    </div>
  );
};
