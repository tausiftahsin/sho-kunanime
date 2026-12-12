import React from 'react';
import { ShieldAlert } from 'lucide-react';

interface AdultAgeGateModalProps {
  title?: string;
  onConfirmYes: () => void;
  onDeclineNo: () => void;
}

export const AdultAgeGateModal: React.FC<AdultAgeGateModalProps> = ({
  title,
  onConfirmYes,
  onDeclineNo,
}) => {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="age-gate-question"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#09090b] border border-red-500/40 shadow-2xl shadow-black/40 dark:shadow-black/80 p-6 sm:p-7 text-center">
        <div className="mx-auto mb-4 w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/40 flex items-center justify-center">
          <span className="font-mono font-extrabold text-lg text-red-500 dark:text-red-400 tracking-tight">18+</span>
        </div>

        <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-red-500 dark:text-red-400 mb-2">
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>Mature / Ecchi Content Warning</span>
        </div>

        <h2 id="age-gate-question" className="text-xl sm:text-2xl font-extrabold text-zinc-950 dark:text-white tracking-tight mb-2">
          Are you over 18?
        </h2>

        {title && (
          <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 mb-2 line-clamp-1">
            {title}
          </p>
        )}

        <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed mb-6">
          This anime is rated 18+ for adult or ecchi themes. Please confirm you are over 18 to continue.
        </p>

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onDeclineNo}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-white font-bold text-sm transition-all active:scale-95 cursor-pointer"
          >
            No
          </button>

          <button
            type="button"
            onClick={onConfirmYes}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-sm shadow-lg shadow-emerald-500/25 transition-all active:scale-95 cursor-pointer"
          >
            Yes
          </button>
        </div>
      </div>
    </div>
  );
};
