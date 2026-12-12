import React, { useState, useEffect } from 'react';
import { Bookmark } from '../types/anime';
import { getBookmarks, removeBookmark, syncBookmarkAdultStatus } from '../services/storage';
import { fetchAnimeArtwork } from '../services/animeApi';
import { useNavigation } from '../context/NavigationContext';
import { Bookmark as BookmarkIcon, Play, Trash2, Star, Compass } from 'lucide-react';

export const BookmarksPage: React.FC = () => {
  const { navigate, goToWatch, goToAnime } = useNavigation();
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [filter, setFilter] = useState<'all' | 'watching' | 'completed'>('all');

  const loadBookmarks = () => {
    setBookmarks(getBookmarks());
  };

  useEffect(() => {
    const current = getBookmarks();
    setBookmarks(current);

    const pendingHydration = current.filter((b) => b.isAdult === undefined);
    if (pendingHydration.length === 0) return;

    const controller = new AbortController();
    pendingHydration.forEach((b) => {
      fetchAnimeArtwork({
        id: b.animeId,
        title: b.title,
        signal: controller.signal,
      })
        .then((art) => {
          if (controller.signal.aborted || !art) return;
          const isAdult = Boolean(art.is_adult);
          syncBookmarkAdultStatus(b.animeId, isAdult);
          setBookmarks(getBookmarks());
        })
        .catch(() => {});
    });

    return () => controller.abort();
  }, []);

  const handleRemove = (e: React.MouseEvent, animeId: number) => {
    e.preventDefault();
    e.stopPropagation();
    removeBookmark(animeId);
    loadBookmarks();
  };

  const filteredBookmarks = bookmarks.filter((b) => {
    if (filter === 'all') return true;
    return b.status === filter;
  });

  return (
    <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12 py-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 text-xs font-bold uppercase tracking-wider mb-2">
            <BookmarkIcon className="w-4 h-4" />
            <span>Personal Collection</span>
          </div>
          <h1 className="text-3xl font-extrabold text-zinc-950 dark:text-white tracking-tight">My Bookmarks</h1>
          <p className="text-zinc-600 dark:text-zinc-400 text-sm mt-1">
            Track watching progress, saved series, and quick-resume episodes.
          </p>
        </div>

        {/* Filter Segmented Control */}
        <div className="flex items-center p-1 bg-zinc-100 dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-xl">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all cursor-pointer ${
              filter === 'all'
                ? 'bg-emerald-500 text-black font-semibold'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white'
            }`}
          >
            All ({bookmarks.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('watching')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all cursor-pointer ${
              filter === 'watching'
                ? 'bg-emerald-500 text-black font-semibold'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white'
            }`}
          >
            Watching
          </button>
        </div>
      </div>

      {bookmarks.length === 0 ? (
        <div className="text-center py-20 bg-zinc-50 dark:bg-[#09090b] rounded-2xl border border-zinc-200 dark:border-zinc-800/90 p-8 max-w-xl mx-auto">
          <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
            <BookmarkIcon className="w-8 h-8" />
          </div>
          <h3 className="text-lg font-bold text-zinc-950 dark:text-white mb-2">No Bookmarks Yet</h3>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 mb-6">
            Bookmark anime while browsing or watching to keep track of your progress and easily resume anytime.
          </p>
          <button
            type="button"
            onClick={() => navigate('/home')}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl shadow-lg shadow-emerald-500/20 transition-all cursor-pointer"
          >
            <Compass className="w-4 h-4" />
            <span>Browse Home</span>
          </button>
        </div>
      ) : filteredBookmarks.length === 0 ? (
        <div className="text-center py-12 text-zinc-500 dark:text-zinc-400 text-sm">
          No anime under this category.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-4">
          {filteredBookmarks.map((bookmark) => (
            <div
              key={bookmark.animeId}
              onClick={() => goToAnime(bookmark.animeId)}
              className="group relative bg-white dark:bg-[#09090b] rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800/90 hover:border-emerald-500/50 transition-all duration-200 cursor-pointer flex flex-col justify-between"
            >
              <div className="flex gap-4 p-4">
                {/* Poster */}
                <div className="relative w-20 aspect-[3/4] shrink-0 rounded-lg overflow-hidden bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                  {bookmark.isAdult && (
                    <span
                      title="18+ Mature / Ecchi Content"
                      className="pointer-events-none absolute top-1.5 left-1.5 z-10 inline-flex items-center px-1.5 py-0.5 rounded bg-red-600/95 text-white border border-red-300/40 font-mono font-extrabold text-[9px] leading-tight shadow-md"
                    >
                      18+
                    </span>
                  )}
                  <img
                    src={bookmark.poster}
                    alt={bookmark.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
                </div>

                {/* Details */}
                <div className="flex-1 flex flex-col justify-between min-w-0">
                  <div>
                    <h3
                      className="text-sm font-semibold text-zinc-950 dark:text-white group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors line-clamp-2 leading-snug mb-1"
                      title={bookmark.title}
                    >
                      {bookmark.title}
                    </h3>

                    {bookmark.score && (
                      <div className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 font-mono tabular-nums mb-1">
                        <Star className="w-3 h-3 fill-emerald-500 dark:fill-emerald-400" />
                        <span>{bookmark.score}</span>
                      </div>
                    )}

                    <div className="text-xs text-zinc-600 dark:text-zinc-400">
                      {bookmark.lastEpisodeWatched ? (
                        <span className="text-emerald-600 dark:text-emerald-300 font-medium">
                          Watched Ep {bookmark.lastEpisodeWatched}
                        </span>
                      ) : (
                        <span>Not started yet</span>
                      )}
                      {bookmark.totalEpisodes && (
                        <span className="text-zinc-500"> / {bookmark.totalEpisodes}</span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        goToWatch(bookmark.animeId, bookmark.lastEpisodeWatched || 1);
                      }}
                      className="flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 dark:hover:text-emerald-300 cursor-pointer"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>{bookmark.lastEpisodeWatched ? 'Resume' : 'Watch'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => handleRemove(e, bookmark.animeId)}
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                      title="Remove from bookmarks"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
