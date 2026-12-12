import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigation } from '../context/NavigationContext';
import { useTheme } from '../context/ThemeContext';
import { fetchRecentAnime, searchAnimeCatalog } from '../services/animeApi';
import { AnimeItem } from '../types/anime';
import { HighlightMatch, matchCategoriesForQuery, scoreAnimeMatch } from '../utils/searchHelpers';
import { Bookmark as BookmarkIcon, Play, Sun, Moon, Search, X, ArrowRight, Star, Tag } from 'lucide-react';

export const Navbar: React.FC = () => {
  const { route, navigate, goToAnime, goToSearch } = useNavigation();
  const { isLightMode, toggleTheme } = useTheme();
  const useLight = isLightMode;

  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [pool, setPool] = useState<AnimeItem[]>([]);
  const [liveResults, setLiveResults] = useState<AnimeItem[]>([]);
  const [liveSearching, setLiveSearching] = useState(false);

  const desktopSearchRef = useRef<HTMLDivElement>(null);
  const mobileSearchRef = useRef<HTMLDivElement>(null);
  const mobileInputRef = useRef<HTMLInputElement>(null);
  const desktopInputRef = useRef<HTMLInputElement>(null);

  // Sync navbar search text with active search route query
  useEffect(() => {
    if (route.name === 'search' && route.query.q) {
      setSearchText(route.query.q);
    }
    setDropdownOpen(false);
    setMobileSearchOpen(false);
  }, [route.name, route.path, route.query.q]);

  const ensurePoolLoaded = () => {
    if (pool.length > 0) return;
    fetchRecentAnime(1, 24)
      .then((res) => {
        if (res?.data?.length) setPool(res.data);
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (mobileSearchOpen) {
      ensurePoolLoaded();
      setTimeout(() => mobileInputRef.current?.focus(), 40);
    }
  }, [mobileSearchOpen]);

  // Live debounced catalog search while typing in Navbar (Desktop or Mobile)
  useEffect(() => {
    const q = searchText.trim();
    if (!q || (!dropdownOpen && !mobileSearchOpen)) {
      if (!q) {
        setLiveResults([]);
        setLiveSearching(false);
      }
      return;
    }

    const controller = new AbortController();
    setLiveSearching(true);
    const timer = setTimeout(() => {
      searchAnimeCatalog({ keyword: q, page: 1 }, undefined, undefined, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            const items = res.data || [];
            setLiveResults(items);
            if (items.length > 0) {
              setPool((prev) => {
                const map = new Map<number, AnimeItem>();
                for (const it of [...items, ...prev]) {
                  if (it?.id && !map.has(it.id)) map.set(it.id, it);
                }
                return Array.from(map.values()).slice(0, 100);
              });
            }
          }
        })
        .catch(() => {
          // Non-fatal in navbar live preview
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLiveSearching(false);
          }
        });
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchText, dropdownOpen, mobileSearchOpen]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      const inDesktop = desktopSearchRef.current?.contains(target);
      const inMobile = mobileSearchRef.current?.contains(target);
      if (!inDesktop && !inMobile) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const quickCategories = useMemo(() => {
    const q = searchText.trim();
    if (!q) return [];
    return matchCategoriesForQuery(q).slice(0, 4);
  }, [searchText]);

  const quickMatches = useMemo(() => {
    const q = searchText.trim();
    if (!q) return [];
    const byId = new Map<number, AnimeItem>();
    for (const item of [...liveResults, ...pool]) {
      if (item?.id && !byId.has(item.id)) byId.set(item.id, item);
    }
    return Array.from(byId.values())
      .map((item) => ({ item, score: scoreAnimeMatch(item, q) }))
      .filter((entry) => entry.score >= 220)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((entry) => entry.item);
  }, [searchText, liveResults, pool]);

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchText.trim();
    if (!q) return;
    setDropdownOpen(false);
    setMobileSearchOpen(false);
    desktopInputRef.current?.blur();
    mobileInputRef.current?.blur();
    goToSearch(q);
  };

  const renderLiveDropdown = () => (
    <div
      className={`rounded-xl border shadow-2xl overflow-hidden ${
        useLight ? 'bg-white border-zinc-200' : 'bg-[#09090b] border-zinc-800'
      }`}
    >
      {quickCategories.length > 0 && (
        <div className="px-2.5 py-2 border-b border-zinc-200 dark:border-zinc-800/80 flex flex-wrap items-center gap-1.5">
          <Tag className="w-3 h-3 text-sky-400 shrink-0" />
          {quickCategories.map((cat) => (
            <button
              key={`nav-cat-${cat.kind}-${cat.value}`}
              type="button"
              onClick={() => {
                setDropdownOpen(false);
                setMobileSearchOpen(false);
                goToSearch(cat.value);
              }}
              className={`px-2 py-0.5 rounded-md text-[11px] border transition-colors cursor-pointer ${
                useLight
                  ? 'bg-zinc-100 border-zinc-200 text-zinc-800 hover:border-emerald-500'
                  : 'bg-[#111111] border-zinc-800 text-zinc-200 hover:border-emerald-500/60'
              }`}
            >
              <HighlightMatch text={cat.name} query={searchText} />
            </button>
          ))}
        </div>
      )}

      {quickMatches.length > 0 ? (
        <div className="p-1.5 divide-y divide-zinc-100 dark:divide-zinc-800/60 max-h-72 overflow-y-auto">
          {quickMatches.map((item) => (
            <button
              key={`nav-q-${item.id}`}
              type="button"
              onClick={() => {
                setDropdownOpen(false);
                setMobileSearchOpen(false);
                goToAnime(item.id);
              }}
              className={`w-full flex items-center gap-2.5 p-2 rounded-lg text-left transition-colors cursor-pointer ${
                useLight ? 'hover:bg-zinc-100' : 'hover:bg-zinc-900'
              }`}
            >
              <img
                src={item.poster}
                alt={item.title}
                referrerPolicy="no-referrer"
                className="w-8 h-11 object-cover rounded shrink-0 bg-zinc-200 dark:bg-zinc-950"
              />
              <div className="min-w-0 flex-1">
                <div className={`text-xs font-semibold truncate ${useLight ? 'text-zinc-950' : 'text-white'}`}>
                  <HighlightMatch text={item.title} query={searchText} />
                </div>
                <div className="flex items-center gap-2 text-[10px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  {item.is_adult && (
                    <span className="px-1 py-0.2 rounded bg-red-600 text-white font-mono font-extrabold text-[9px]">
                      18+
                    </span>
                  )}
                  {item.score && Number(item.score) > 0 && (
                    <span className="inline-flex items-center gap-0.5 text-emerald-500 dark:text-emerald-400 font-mono">
                      <Star className="w-2.5 h-2.5 fill-emerald-500 dark:fill-emerald-400" />
                      {item.score}
                    </span>
                  )}
                  {item.terms_by_type?.type?.[0] && <span>{item.terms_by_type.type[0]}</span>}
                  {item.year && <span>{item.year}</span>}
                </div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="px-3 py-3 text-xs text-zinc-500 dark:text-zinc-400 text-center">
          {liveSearching ? 'Searching catalog...' : 'Press Enter to search full catalog'}
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          setDropdownOpen(false);
          setMobileSearchOpen(false);
          goToSearch(searchText);
        }}
        className="w-full flex items-center justify-between px-3 py-2.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 border-t border-zinc-200 dark:border-zinc-800/80 transition-colors cursor-pointer"
      >
        <span className="truncate">
          View all results for &ldquo;{searchText.trim()}&rdquo;
        </span>
        <ArrowRight className="w-3.5 h-3.5 shrink-0 ml-2" />
      </button>
    </div>
  );

  return (
    <header
      className={`sticky top-0 z-40 w-full backdrop-blur-md border-b transition-colors ${
        useLight ? 'bg-white/95 border-zinc-200' : 'bg-black/95 border-zinc-900'
      }`}
    >
      <div className="w-full px-2.5 sm:px-6 lg:px-10 xl:px-12 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-5">
        {/* Left Group: Brand Wordmark + Home & Bookmarks */}
        <div className="flex items-center gap-2.5 sm:gap-6 min-w-0">
          <button
            onClick={() => navigate('/')}
            className="flex items-center gap-1.5 sm:gap-2 group text-left whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg p-0.5 sm:p-1"
            aria-label="AniStream Home"
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-emerald-500 flex items-center justify-center text-black font-extrabold text-sm shadow-md shadow-emerald-500/20 group-hover:scale-105 transition-transform">
              <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-black text-black ml-0.5" />
            </div>
            <span className={`text-sm sm:text-xl font-extrabold tracking-tight ${useLight ? 'text-zinc-950' : 'text-white'}`}>
              Ani<span className="text-emerald-500">Stream</span>
            </span>
          </button>

          <nav className="flex items-center gap-1.5 sm:gap-4 min-w-0 text-xs sm:text-sm font-medium">
            <button
              onClick={() => navigate('/home')}
              className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer px-1.5 py-1.5 rounded-lg ${
                route.name === 'home'
                  ? 'text-emerald-500 font-semibold'
                  : useLight
                    ? 'text-zinc-600 hover:text-zinc-950'
                    : 'text-zinc-300 hover:text-white'
              }`}
            >
              Home
            </button>

            <button
              onClick={() => navigate('/bookmarks')}
              aria-label="Bookmarks"
              title="Bookmarks"
              className={`inline-flex items-center justify-center p-2 rounded-lg transition-colors shrink-0 cursor-pointer ${
                route.name === 'bookmarks'
                  ? 'text-emerald-500 bg-emerald-500/10'
                  : useLight
                    ? 'text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100'
                    : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
              }`}
            >
              <BookmarkIcon className={`w-4 h-4 ${route.name === 'bookmarks' ? 'fill-emerald-500' : ''}`} />
            </button>
          </nav>
        </div>

        {/* Zone 3: Quick Search + Theme Toggle */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* Desktop Search Form (Press Enter -> Search Results Page) */}
          <div ref={desktopSearchRef} className="relative hidden md:block">
            <form onSubmit={handleSubmitSearch} className="relative flex items-center">
              <Search className="w-3.5 h-3.5 absolute left-3 text-slate-400 pointer-events-none" />
              <input
                ref={desktopInputRef}
                type="text"
                value={searchText}
                onFocus={() => {
                  ensurePoolLoaded();
                  if (searchText.trim()) setDropdownOpen(true);
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearchText(val);
                  setDropdownOpen(val.trim().length > 0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setDropdownOpen(false);
                    desktopInputRef.current?.blur();
                  }
                }}
                placeholder="Search anime..."
                aria-label="Search anime"
                className={`w-48 lg:w-64 pl-8 pr-8 py-1.5 text-xs rounded-xl border transition-colors focus:outline-none focus:border-emerald-500 ${
                  useLight
                    ? 'bg-zinc-100 border-zinc-200 text-zinc-950 placeholder:text-zinc-500'
                    : 'bg-[#09090b] border-zinc-800 text-zinc-100 placeholder:text-zinc-500'
                }`}
              />
              {searchText ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchText('');
                    setLiveResults([]);
                    setDropdownOpen(false);
                  }}
                  aria-label="Clear search"
                  className="absolute right-2.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : null}
            </form>

            {dropdownOpen && searchText.trim().length > 0 && (
              <div className="absolute right-0 top-full mt-2 w-80 z-50">
                {renderLiveDropdown()}
              </div>
            )}
          </div>

          {/* Mobile Search Toggle Button */}
          <button
            type="button"
            onClick={() => setMobileSearchOpen((prev) => !prev)}
            aria-label={mobileSearchOpen ? 'Close search' : 'Open search'}
            className={`md:hidden p-2 rounded-lg border transition-all active:scale-95 cursor-pointer ${
              mobileSearchOpen
                ? 'bg-emerald-500 border-emerald-400 text-black'
                : useLight
                  ? 'bg-zinc-100 hover:bg-zinc-200 border-zinc-200 text-zinc-700'
                  : 'bg-[#09090b] hover:bg-zinc-900 border-zinc-800 text-zinc-300 hover:text-white'
            }`}
          >
            {mobileSearchOpen ? <X className="w-4 h-4" /> : <Search className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isLightMode ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
            title={isLightMode ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
            className={`p-2 rounded-lg border transition-all active:scale-95 cursor-pointer shrink-0 ${
              useLight
                ? 'bg-zinc-100 hover:bg-zinc-200 border-zinc-200 text-zinc-950'
                : 'bg-[#09090b] hover:bg-zinc-900 border-zinc-800 text-white'
            }`}
          >
            {isLightMode ? (
              <Moon className="w-4 h-4 text-zinc-950" />
            ) : (
              <Sun className="w-4 h-4 text-white" />
            )}
          </button>
        </div>
      </div>

      {/* Expandable Mobile Search Bar + Live Exact Matches */}
      {mobileSearchOpen && (
        <div
          ref={mobileSearchRef}
          className={`md:hidden border-t px-3 py-2.5 ${
            useLight ? 'bg-white border-zinc-200' : 'bg-black border-zinc-900'
          }`}
        >
          <form onSubmit={handleSubmitSearch} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-emerald-500" />
              <input
                ref={mobileInputRef}
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search anime..."
                aria-label="Search anime mobile"
                className={`w-full pl-9 pr-8 py-2 text-sm rounded-xl border focus:outline-none focus:border-emerald-500 ${
                  useLight
                    ? 'bg-zinc-100 border-zinc-200 text-zinc-950 placeholder:text-zinc-500'
                    : 'bg-[#09090b] border-zinc-800 text-white placeholder:text-zinc-500'
                }`}
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchText('');
                    setLiveResults([]);
                  }}
                  aria-label="Clear mobile search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              className="px-3.5 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl shrink-0 cursor-pointer"
            >
              Search
            </button>
          </form>

          {searchText.trim().length > 0 && (
            <div className="mt-2">
              {renderLiveDropdown()}
            </div>
          )}
        </div>
      )}
    </header>
  );
};
