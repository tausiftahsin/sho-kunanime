import React from 'react';
import { useNavigation } from '../context/NavigationContext';

export const Footer: React.FC = () => {
  const { navigate, route } = useNavigation();
  const isHome = route.name === 'home';

  return (
    <footer
      className={`w-full bg-white dark:bg-black border-t border-zinc-200 dark:border-zinc-900 mt-20 pt-12 ${
        isHome ? 'pb-6' : 'pb-12'
      } text-zinc-600 dark:text-zinc-400 text-sm transition-colors`}
    >
      <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12">
        <div className="flex flex-col md:flex-row items-center justify-between gap-6 pb-8 border-b border-zinc-200 dark:border-zinc-900">
          <div className="flex items-center gap-3">
            <div className="w-6 h-6 rounded-md bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-600 dark:text-emerald-400 text-xs font-bold">
              AS
            </div>
            <span className="font-semibold text-zinc-950 dark:text-white tracking-tight">AniStream</span>
            <span className="text-zinc-400 dark:text-zinc-600">·</span>
            <span className="text-xs text-zinc-500 dark:text-zinc-500">
              Real-time Anime Catalog powered by Megaplay &amp; Flixcloud
            </span>
          </div>

          <div className="flex items-center gap-6 text-xs text-zinc-600 dark:text-zinc-400">
            <button
              onClick={() => navigate('/home')}
              className="hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors cursor-pointer"
            >
              Home
            </button>
            <button
              onClick={() => navigate('/bookmarks')}
              className="hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors cursor-pointer"
            >
              My Bookmarks
            </button>
          </div>
        </div>

        <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500">
          <p>© {new Date().getFullYear()} AniStream. Stream data sourced via Megaplay and Flixcloud.</p>
          <p className="text-zinc-400 dark:text-zinc-600">
            All embeds and trademarks belong to their respective copyright holders.
          </p>
        </div>

        {isHome && (
          <div className="mt-6 pt-4 border-t border-zinc-200/70 dark:border-zinc-900/80 text-center">
            <p className="text-xs font-medium tracking-wide text-zinc-500 dark:text-zinc-400">
              credit: <span className="text-zinc-700 dark:text-zinc-200 font-semibold">ｲ丂ひ乃ﾑズﾉ</span> and{' '}
              <span className="text-zinc-700 dark:text-zinc-200 font-semibold">Sho-Kun</span>
            </p>
          </div>
        )}
      </div>
    </footer>
  );
};
