import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface HorizontalAnimeRowProps {
  children: React.ReactNode;
  ariaLabel?: string;
}

export const HorizontalAnimeRow: React.FC<HorizontalAnimeRowProps> = ({ children, ariaLabel }) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollButtons = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 8);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  }, []);

  useEffect(() => {
    updateScrollButtons();
    const el = trackRef.current;
    if (!el) return;

    const observer = new ResizeObserver(updateScrollButtons);
    observer.observe(el);
    window.addEventListener('resize', updateScrollButtons);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateScrollButtons);
    };
  }, [updateScrollButtons, children]);

  const scrollByDirection = (dir: 'left' | 'right') => {
    const el = trackRef.current;
    if (!el) return;
    const distance = Math.max(260, Math.round(el.clientWidth * 0.78));
    el.scrollBy({
      left: dir === 'left' ? -distance : distance,
      behavior: 'smooth',
    });
  };

  return (
    <div className="relative group/row">
      {canScrollLeft && (
        <button
          type="button"
          onClick={() => scrollByDirection('left')}
          aria-label={ariaLabel ? `Scroll ${ariaLabel} left` : 'Scroll left'}
          className="hidden sm:flex items-center justify-center absolute left-1 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-white/90 dark:bg-black/85 hover:bg-emerald-500 text-zinc-900 dark:text-white hover:text-black border border-zinc-200 dark:border-white/15 backdrop-blur-md shadow-lg opacity-0 group-hover/row:opacity-100 focus:opacity-100 transition-all cursor-pointer active:scale-95"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
      )}

      <div
        ref={trackRef}
        onScroll={updateScrollButtons}
        role="region"
        aria-label={ariaLabel}
        className="flex flex-nowrap items-stretch gap-3 sm:gap-3.5 overflow-x-auto no-scrollbar scroll-smooth snap-x snap-mandatory py-1.5"
      >
        {children}
      </div>

      {canScrollRight && (
        <button
          type="button"
          onClick={() => scrollByDirection('right')}
          aria-label={ariaLabel ? `Scroll ${ariaLabel} right` : 'Scroll right'}
          className="hidden sm:flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-white/90 dark:bg-black/85 hover:bg-emerald-500 text-zinc-900 dark:text-white hover:text-black border border-zinc-200 dark:border-white/15 backdrop-blur-md shadow-lg opacity-0 group-hover/row:opacity-100 focus:opacity-100 transition-all cursor-pointer active:scale-95"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      )}
    </div>
  );
};
