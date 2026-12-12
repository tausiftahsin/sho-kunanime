import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimeItem } from '../types/anime';
import { searchAnimeCatalog } from '../services/animeApi';
import { AnimeCard } from '../components/AnimeCard';
import { useNavigation } from '../context/NavigationContext';
import {
  extractSearchTokens,
  matchCategoriesForQuery,
  scoreAnimeMatch,
} from '../utils/searchHelpers';
import {
  Search,
  ArrowLeft,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';

const TYPE_OPTIONS = ['All', 'TV', 'Movie', 'OVA', 'ONA', 'Special'];
const SORT_OPTIONS = [
  { label: 'Most Relevant', value: 'default' },
  { label: 'Highest Rated', value: 'score' },
  { label: 'Recently Updated', value: 'latest-updated' },
  { label: 'Most Popular', value: 'most-viewed' },
  { label: 'Title (A–Z)', value: 'name-az' },
];

export const SearchResultsPage: React.FC = () => {
  const { route, navigate, goToSearch } = useNavigation();
  const activeQuery = (route.query.q || '').trim();

  const [inputValue, setInputValue] = useState(activeQuery);
  const [selectedType, setSelectedType] = useState('All');
  const [selectedAudio, setSelectedAudio] = useState<'All' | 'sub' | 'dub'>('All');
  const [sortBy, setSortBy] = useState('default');
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [results, setResults] = useState<AnimeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [didYouMean, setDidYouMean] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setInputValue(activeQuery);
    setCurrentPage(1);
    setSelectedType('All');
    setSelectedAudio('All');
    setSortBy('default');
  }, [activeQuery]);

  useEffect(() => {
    if (!activeQuery) {
      setResults([]);
      setLoading(false);
      setError(null);
      setDidYouMean(null);
      setTotalPages(1);
      return;
    }

    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    const runSearch = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await searchAnimeCatalog(
          {
            keyword: activeQuery,
            type: selectedType,
            audio: selectedAudio,
            sort: sortBy,
            page: currentPage,
          },
          undefined,
          undefined,
          controller.signal
        );
        setResults(res.data || []);
        setTotalPages(res.pagination?.total_pages || 1);
        setDidYouMean(res.diagnostics?.didYouMean || null);
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Failed to load search results');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    runSearch();
    return () => {
      controller.abort();
    };
  }, [activeQuery, selectedType, selectedAudio, sortBy, currentPage]);

  const matchedCategories = useMemo(
    () => (activeQuery ? matchCategoriesForQuery(activeQuery).slice(0, 6) : []),
    [activeQuery]
  );

  const filteredResults = useMemo(() => {
    let list = [...results];
    const effectiveQ = (didYouMean || activeQuery).trim();
    if (effectiveQ) {
      const tokens = extractSearchTokens(effectiveQ);
      list = list
        .filter((item) => {
          const t = (item.title || '').toLowerCase().replace(/[^\w\s-]/g, ' ');
          const alt = (item.alternative || '').toLowerCase().replace(/[^\w\s-]/g, ' ');
          const genres = (item.terms_by_type?.genre || []).join(' ').toLowerCase();
          const types = (item.terms_by_type?.type || []).join(' ').toLowerCase();
          const combined = `${t} ${alt} ${genres} ${types}`;
          return (
            combined.includes(effectiveQ.toLowerCase()) ||
            tokens.every((tok) => combined.includes(tok)) ||
            scoreAnimeMatch(item, effectiveQ) >= 220
          );
        })
        .sort((a, b) => {
          if (sortBy !== 'default') return 0;
          return scoreAnimeMatch(b, effectiveQ) - scoreAnimeMatch(a, effectiveQ);
        });
    }

    if (selectedType !== 'All') {
      const tTarget = selectedType.toLowerCase();
      list = list.filter((item) =>
        (item.terms_by_type?.type || []).some((t) => t.toLowerCase() === tTarget)
      );
    }

    if (selectedAudio === 'dub') {
      list = list.filter((item) => item.is_dub && item.is_dub > 0);
    } else if (selectedAudio === 'sub') {
      list = list.filter((item) => item.is_sub && item.is_sub > 0);
    }

    if (sortBy === 'score') {
      list.sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
    } else if (sortBy === 'name-az') {
      list.sort((a, b) => a.title.localeCompare(b.title));
    }

    return list;
  }, [results, didYouMean, activeQuery, selectedType, selectedAudio, sortBy]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (trimmed) {
      goToSearch(trimmed);
    }
  };

  return (
    <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12 py-6 sm:py-8">
      {/* Top Navigation Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <button
          type="button"
          onClick={() => navigate('/home')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Home</span>
        </button>
      </div>

      {/* Header + Dedicated Search Form */}
      <div className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-extrabold text-zinc-950 dark:text-white tracking-tight mb-3">
          {activeQuery ? (
            <>
              Search Results for{' '}
              <span className="text-emerald-600 dark:text-emerald-400">&ldquo;{activeQuery}&rdquo;</span>
            </>
          ) : (
            'Search Anime'
          )}
        </h1>

        <form onSubmit={handleSubmit} className="flex items-center gap-2 max-w-2xl">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-emerald-500 dark:text-emerald-400" />
            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder="Search anime title, character, or genre..."
              aria-label="Search anime"
              className="w-full pl-10 pr-9 py-2.5 bg-zinc-100 dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-xl text-sm text-zinc-950 dark:text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500 transition-colors"
            />
            {inputValue && (
              <button
                type="button"
                onClick={() => setInputValue('')}
                aria-label="Clear input"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <button
            type="submit"
            className="px-4 sm:px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs sm:text-sm rounded-xl transition-colors shrink-0 cursor-pointer active:scale-95"
          >
            Search
          </button>
        </form>
      </div>

      {/* Typo Correction Banner */}
      {didYouMean && (
        <div className="mb-4 flex items-center justify-between p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-500/40 rounded-xl text-xs text-emerald-800 dark:text-emerald-200">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              Showing results for <span className="font-bold text-zinc-950 dark:text-white">&ldquo;{didYouMean}&rdquo;</span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => goToSearch(didYouMean)}
            className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline font-semibold ml-2 cursor-pointer"
          >
            Search &ldquo;{didYouMean}&rdquo;
          </button>
        </div>
      )}

      {/* Matching Genres Shortcut Strip */}
      {matchedCategories.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-zinc-600 dark:text-zinc-400 font-medium flex items-center gap-1 mr-1">
            <Tag className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
            <span>Categories:</span>
          </span>
          {matchedCategories.map((cat) => (
            <button
              key={`sr-cat-${cat.kind}-${cat.value}`}
              type="button"
              onClick={() => goToSearch(cat.value)}
              className="px-2.5 py-1 rounded-lg bg-zinc-100 dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-emerald-500/60 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors cursor-pointer"
            >
              {cat.name}
            </button>
          ))}
        </div>
      )}

      {/* Compact Type / Audio / Sort Controls */}
      {activeQuery && (
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6 pb-4 border-b border-zinc-200 dark:border-zinc-900">
          <div className="flex flex-wrap items-center gap-1.5">
            {TYPE_OPTIONS.map((typeOpt) => (
              <button
                key={typeOpt}
                type="button"
                onClick={() => {
                  setSelectedType(typeOpt);
                  setCurrentPage(1);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  selectedType === typeOpt
                    ? 'bg-emerald-500 text-black font-bold'
                    : 'bg-zinc-100 dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                }`}
              >
                {typeOpt}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2.5">
            <select
              value={selectedAudio}
              onChange={(e) => {
                setSelectedAudio(e.target.value as 'All' | 'sub' | 'dub');
                setCurrentPage(1);
              }}
              aria-label="Filter by audio"
              className="bg-zinc-100 dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 text-zinc-800 dark:text-zinc-200 text-xs rounded-xl px-3 py-2 focus:outline-none focus:border-emerald-500 cursor-pointer"
            >
              <option value="All">All Audio</option>
              <option value="sub">Subbed</option>
              <option value="dub">Dubbed</option>
            </select>

            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400 hidden sm:block" />
              <select
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value);
                  setCurrentPage(1);
                }}
                aria-label="Sort results"
                className="bg-zinc-100 dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 text-zinc-800 dark:text-zinc-200 text-xs rounded-xl px-3 py-2 focus:outline-none focus:border-emerald-500 cursor-pointer"
              >
                {SORT_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Results Content */}
      {!activeQuery ? (
        <div className="text-center py-16 bg-zinc-50 dark:bg-[#09090b] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-8">
          <Search className="w-10 h-10 text-zinc-400 dark:text-zinc-500 mx-auto mb-3" />
          <p className="text-zinc-950 dark:text-white font-semibold mb-1">Enter a title to search</p>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 mb-5">
            Type any anime name above and press Enter or click Search.
          </p>
          <button
            type="button"
            onClick={() => navigate('/home')}
            className="px-4 py-2 bg-emerald-500 text-black text-xs font-bold rounded-xl hover:bg-emerald-400 cursor-pointer"
          >
            Back to Home
          </button>
        </div>
      ) : loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 2xl:grid-cols-8 gap-3.5 sm:gap-4">
          {[...Array(12)].map((_, i) => (
            <div key={i} className="aspect-[3/4] bg-zinc-200 dark:bg-zinc-900 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="text-center py-16 bg-zinc-50 dark:bg-[#09090b] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-8">
          <p className="text-red-500 dark:text-red-400 text-sm mb-4">{error}</p>
          <button
            type="button"
            onClick={() => goToSearch(activeQuery)}
            className="px-4 py-2 bg-emerald-500 text-black text-xs font-bold rounded-xl hover:bg-emerald-400 cursor-pointer"
          >
            Retry Search
          </button>
        </div>
      ) : filteredResults.length === 0 ? (
        <div className="text-center py-16 bg-zinc-50 dark:bg-[#09090b] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-8">
          <p className="text-zinc-950 dark:text-white font-semibold mb-1">
            No results found for &ldquo;{activeQuery}&rdquo;
          </p>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 mb-6">
            Try another spelling or switch the type filter back to All.
          </p>
          <div className="flex flex-wrap justify-center gap-2.5">
            {selectedType !== 'All' || selectedAudio !== 'All' ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedType('All');
                  setSelectedAudio('All');
                }}
                className="px-4 py-2 bg-emerald-500 text-black text-xs font-bold rounded-xl hover:bg-emerald-400 cursor-pointer"
              >
                Show All Types
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => navigate('/home')}
              className="px-4 py-2 bg-zinc-200 dark:bg-zinc-900 text-zinc-900 dark:text-white text-xs font-semibold rounded-xl hover:bg-zinc-300 dark:hover:bg-zinc-800 cursor-pointer"
            >
              Back to Home
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-400 mb-4 px-1">
            <span>
              Found <span className="text-zinc-950 dark:text-white font-semibold">{filteredResults.length}</span> results
            </span>
            <span className="font-mono tabular-nums">
              Page {currentPage} of {totalPages}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 2xl:grid-cols-8 gap-3.5 sm:gap-4 mb-10">
            {filteredResults.map((anime) => (
              <AnimeCard key={`sr-${anime.id}`} anime={anime} highlightQuery={activeQuery} />
            ))}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-zinc-200 dark:border-zinc-900 pt-6">
              <span className="text-xs text-zinc-600 dark:text-zinc-400 font-mono tabular-nums">
                Page {currentPage} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg bg-zinc-100 dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => p + 1)}
                  className="flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg bg-zinc-100 dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
