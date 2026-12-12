import React, { useEffect, useState } from 'react';
import { Play, X, SkipForward } from 'lucide-react';

interface AutoNextModalProps {
  nextEpisodeNumber: number;
  nextEpisodeTitle?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export const AutoNextModal: React.FC<AutoNextModalProps> = ({
  nextEpisodeNumber,
  nextEpisodeTitle,
  onConfirm,
  onCancel,
}) => {
  const [secondsLeft, setSecondsLeft] = useState(5);

  useEffect(() => {
    if (secondsLeft <= 0) {
      onConfirm();
      return;
    }

    const timer = setInterval(() => {
      setSecondsLeft((prev) => prev - 1);
    }, 1000);

    return () => clearInterval(timer);
  }, [secondsLeft, onConfirm]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-sm bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-zinc-800 rounded-2xl p-6 shadow-2xl text-center relative">
        <button
          onClick={onCancel}
          className="absolute top-4 right-4 p-1.5 rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          aria-label="Cancel auto next"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="w-12 h-12 mx-auto mb-4 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-500 dark:text-emerald-400">
          <SkipForward className="w-6 h-6" />
        </div>

        <h3 className="text-lg font-bold text-zinc-950 dark:text-white mb-1">Up Next: Episode {nextEpisodeNumber}</h3>
        {nextEpisodeTitle && (
          <p className="text-xs text-zinc-600 dark:text-zinc-400 mb-4 truncate">{nextEpisodeTitle}</p>
        )}

        <div className="my-4">
          <div className="text-3xl font-extrabold text-emerald-500 dark:text-emerald-400 font-mono tabular-nums mb-1">
            {secondsLeft}s
          </div>
          <p className="text-xs text-zinc-600 dark:text-zinc-400">Playing next episode automatically</p>
        </div>

        <div className="flex items-center gap-3 mt-6">
          <button
            onClick={onCancel}
            className="flex-1 py-2.5 px-4 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold flex items-center justify-center gap-1.5 transition-all shadow-md shadow-emerald-500/20 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-black" />
            Play Now
          </button>
        </div>
      </div>
    </div>
  );
};
