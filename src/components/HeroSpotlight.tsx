import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { AnimeItem } from '../types/anime';
import { fetchAnimeArtwork } from '../services/animeApi';
import { useNavigation } from '../context/NavigationContext';
import { Play, Star, Plus, Check, ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { isAnimeBookmarked, toggleBookmark } from '../services/storage';

interface HeroSpotlightProps {
  anime?: AnimeItem;
  items?: AnimeItem[];
  onBookmarkChange?: () => void;
}

interface DustParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  delay: number;
  maxLife: number;
  spriteIdx: number;
  alpha: number;
  phase: number;
}

function getCleanDisplayTitle(item: AnimeItem): string {
  const base = item.clean_title || item.title || '';
  return base
    .replace(/\s*\[(Uncensored|Sub|Dub|TV)\]\s*/gi, ' ')
    .replace(/\s*\((TV|Dub|Sub|Uncensored)\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getTitleMonogram(title: string): string {
  const words = title
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (words.length === 0) return 'AS';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function isLowResThumb(url?: string): boolean {
  if (!url) return true;
  return url.toLowerCase().includes('/thumbnail/');
}

function toProxiedUrl(url: string): string {
  if (!url || url.startsWith('/api/anime/image-proxy')) return url;
  return `/api/anime/image-proxy?url=${encodeURIComponent(url)}`;
}

export const HeroSpotlight: React.FC<HeroSpotlightProps> = ({ anime, items, onBookmarkChange }) => {
  const { goToWatch, goToAnime } = useNavigation();

  const rawSlides = useMemo(() => {
    if (items && items.length > 0) return items;
    return anime ? [anime] : [];
  }, [items, anime]);

  const [hydratedMap, setHydratedMap] = useState<Record<number, Partial<AnimeItem>>>({});
  const slides = useMemo(() => {
    return rawSlides.map((item) => {
      const patch = hydratedMap[item.id];
      return patch ? { ...item, ...patch } : item;
    });
  }, [rawSlides, hydratedMap]);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ballSpritesRef = useRef<HTMLCanvasElement[] | null>(null);
  const rafRef = useRef<number | null>(null);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeIndexRef = useRef(0);
  const transitionSeqRef = useRef(0);

  const touchStartRef = useRef<{
    x: number;
    y: number;
    active: boolean;
    lockedVertical: boolean;
  }>({
    x: 0,
    y: 0,
    active: false,
    lockedVertical: false,
  });

  const [activeIndex, setActiveIndex] = useState(0);
  const [exitingState, setExitingState] = useState<{ idx: number; seq: number } | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [logoErrors, setLogoErrors] = useState<Record<number, boolean>>({});
  const [logoProxyRetry, setLogoProxyRetry] = useState<Record<number, boolean>>({});
  const [bgProxyRetry, setBgProxyRetry] = useState<Record<string, boolean>>({});
  const [bookmarkedMap, setBookmarkedMap] = useState<Record<number, boolean>>(() => {
    const initial: Record<number, boolean> = {};
    for (const item of rawSlides) {
      initial[item.id] = isAnimeBookmarked(item.id);
    }
    return initial;
  });

  // Real-time background artwork, logo, clean name, & 18+ status hydration for every slide
  useEffect(() => {
    if (rawSlides.length === 0) return;
    const controller = new AbortController();

    rawSlides.forEach((item) => {
      fetchAnimeArtwork({
        id: item.id,
        title: item.title,
        alternative: item.alternative,
        aniId: item.ani_id,
        malId: item.mal_id,
        year: item.year,
        signal: controller.signal,
      })
        .then((art) => {
          if (controller.signal.aborted || !art) return;
          setHydratedMap((prev) => ({
            ...prev,
            [item.id]: {
              ani_id: art.ani_id || item.ani_id,
              mal_id: art.mal_id || item.mal_id,
              clean_title: art.clean_title || item.clean_title,
              clear_logo: art.clear_logo || item.clear_logo,
              background_image: art.background_image || item.background_image,
              poster: art.poster || item.poster,
              is_adult: Boolean(item.is_adult) || Boolean(art.is_adult),
            },
          }));
          if (art.clear_logo && art.clear_logo !== item.clear_logo) {
            setLogoErrors((prev) => {
              if (!prev[item.id]) return prev;
              const copy = { ...prev };
              delete copy[item.id];
              return copy;
            });
          }
        })
        .catch(() => {
          // Non-fatal
        });
    });

    return () => controller.abort();
  }, [rawSlides]);

  useEffect(() => {
    const sync = () => {
      setBookmarkedMap(() => {
        const next: Record<number, boolean> = {};
        for (const item of slides) {
          next[item.id] = isAnimeBookmarked(item.id);
        }
        return next;
      });
    };
    sync();
    window.addEventListener('anistream-bookmarks-changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('anistream-bookmarks-changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, [slides]);

  useEffect(() => {
    if (activeIndex >= slides.length && slides.length > 0) {
      activeIndexRef.current = 0;
      setActiveIndex(0);
    }
  }, [slides.length, activeIndex]);

  useEffect(() => {
    return () => {
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const scheduleResume = useCallback((delayMs = 3000) => {
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = setTimeout(() => {
      setIsPaused(false);
    }, delayMs);
  }, []);

  // Pre-render tiny smooth round ball sprites once for zero-allocation 60fps+ rendering
  const getBallSprites = useCallback((): HTMLCanvasElement[] => {
    if (ballSpritesRef.current) return ballSpritesRef.current;
    const colors = [
      'rgba(248, 250, 252, 1)',
      'rgba(226, 232, 240, 1)',
      'rgba(148, 163, 184, 1)',
      'rgba(110, 231, 183, 1)',
      'rgba(52, 211, 153, 1)',
    ];
    const sprites = colors.map((col) => {
      const off = document.createElement('canvas');
      off.width = 12;
      off.height = 12;
      const octx = off.getContext('2d');
      if (octx) {
        const grad = octx.createRadialGradient(6, 6, 0.5, 6, 6, 5.5);
        grad.addColorStop(0, col);
        grad.addColorStop(0.65, col);
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        octx.fillStyle = grad;
        octx.beginPath();
        octx.arc(6, 6, 5.5, 0, Math.PI * 2);
        octx.fill();
      }
      return off;
    });
    ballSpritesRef.current = sprites;
    return sprites;
  }, []);

  // Telegram-style micro flying balls disintegration burst strictly contained inside banner
  const triggerTelegramDust = useCallback(
    (direction: 1 | -1) => {
      const container = containerRef.current;
      const canvas = canvasRef.current;
      if (!container || !canvas) return;

      if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return;
      }

      const width = Math.max(300, container.clientWidth);
      const height = Math.max(300, container.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (rafRef.current) cancelAnimationFrame(rafRef.current);

      const sprites = getBallSprites();
      const spriteCount = sprites.length;
      const isMobile = width < 640;
      const count = isMobile ? 2200 : 3400;
      const particles: DustParticle[] = new Array(count);

      for (let i = 0; i < count; i++) {
        const px = Math.random() * width;
        const biasY = Math.random() < 0.7 ? 0.14 + Math.random() * 0.8 : Math.random();
        const py = biasY * height;

        const progressX = direction > 0 ? px / width : 1 - px / width;
        const delay = progressX * 220 + Math.random() * 110;

        const driftX = direction * (0.55 + Math.random() * 1.85) + (Math.random() - 0.5) * 0.85;
        const driftY = -(0.45 + Math.random() * 1.85);

        particles[i] = {
          x: px,
          y: py,
          vx: driftX,
          vy: driftY,
          radius: isMobile ? 0.7 + Math.random() * 1.0 : 0.8 + Math.random() * 1.15,
          delay,
          maxLife: 420 + Math.random() * 280,
          spriteIdx: (Math.random() * spriteCount) | 0,
          alpha: 0.55 + Math.random() * 0.45,
          phase: Math.random() * Math.PI * 2,
        };
      }

      const startTime = performance.now();
      let prevTime = startTime;

      const tick = (now: number) => {
        const elapsed = now - startTime;
        const dt = Math.min(32, now - prevTime) / 16.667;
        prevTime = now;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);

        let aliveCount = 0;

        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          if (elapsed < p.delay) {
            aliveCount++;
            continue;
          }

          const age = elapsed - p.delay;
          if (age >= p.maxLife) continue;

          aliveCount++;
          const progress = age / p.maxLife;
          p.x += p.vx * dt + Math.sin(age * 0.02 + p.phase) * 0.34 * dt;
          p.y += p.vy * dt;
          p.vx *= 0.992;
          p.vy -= 0.016 * dt;

          const opacity = p.alpha * (1 - progress * progress);
          const curR = Math.max(0.45, p.radius * (1 - progress * 0.4));
          const diam = curR * 2.3;

          ctx.globalAlpha = opacity;
          ctx.drawImage(sprites[p.spriteIdx], p.x - curR, p.y - curR, diam, diam);
        }

        ctx.globalAlpha = 1;

        if (aliveCount > 0 && elapsed < 900) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          ctx.clearRect(0, 0, width, height);
          rafRef.current = null;
        }
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [getBallSprites]
  );

  const goToSlide = useCallback(
    (index: number, explicitDirection?: 1 | -1) => {
      if (slides.length <= 1) return;
      const currentIdx = activeIndexRef.current;
      const targetIdx = ((index % slides.length) + slides.length) % slides.length;
      if (targetIdx === currentIdx) return;

      const direction: 1 | -1 =
        explicitDirection ??
        (index > currentIdx || (currentIdx === slides.length - 1 && targetIdx === 0) ? 1 : -1);

      transitionSeqRef.current += 1;
      const seq = transitionSeqRef.current;

      setExitingState({ idx: currentIdx, seq });
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
      exitTimerRef.current = setTimeout(() => {
        setExitingState((prev) => (prev?.seq === seq ? null : prev));
      }, 600);

      activeIndexRef.current = targetIdx;
      setActiveIndex(targetIdx);
      triggerTelegramDust(direction);
    },
    [slides.length, triggerTelegramDust]
  );

  // Auto-advance spotlight anime strictly inside the banner (4s while mouse hovers/tracks, 3s otherwise)
  useEffect(() => {
    if (slides.length <= 1 || isPaused) return;
    const delayMs = isHovered ? 4000 : 3000;
    const intervalId = setInterval(() => {
      goToSlide(activeIndexRef.current + 1, 1);
    }, delayMs);

    return () => clearInterval(intervalId);
  }, [slides.length, isPaused, isHovered, goToSlide]);

  // Left-to-right touch swipe ONLY for mobile screens (< 640px). PC relies strictly on buttons & auto-change.
  const handleTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (slides.length <= 1 || e.touches.length !== 1) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 640) return;
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    setIsPaused(true);
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      active: true,
      lockedVertical: false,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    if (!touchStartRef.current.active || touchStartRef.current.lockedVertical || e.touches.length !== 1) {
      return;
    }
    const dx = e.touches[0].clientX - touchStartRef.current.x;
    const dy = e.touches[0].clientY - touchStartRef.current.y;
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
      touchStartRef.current.lockedVertical = true;
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    if (!touchStartRef.current.active) return;
    scheduleResume(3000);
    const st = touchStartRef.current;
    touchStartRef.current.active = false;
    if (st.lockedVertical || e.changedTouches.length === 0) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 640) return;

    const dx = e.changedTouches[0].clientX - st.x;
    const dy = e.changedTouches[0].clientY - st.y;

    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      const dir: 1 | -1 = dx < 0 ? 1 : -1;
      goToSlide(activeIndexRef.current + dir, dir);
    }
  };

  const handleBookmark = (item: AnimeItem) => {
    const newState = toggleBookmark({
      animeId: item.id,
      title: item.title,
      poster: item.poster,
      score: item.score,
      totalEpisodes: item.episodes,
      status: 'watching',
      isAdult: Boolean(item.is_adult),
    });
    setBookmarkedMap((prev) => ({ ...prev, [item.id]: newState }));
    onBookmarkChange?.();
  };

  if (slides.length === 0) return null;

  return (
    <section
      ref={containerRef}
      aria-label="Featured Spotlight"
      className="hero-dark-surface relative w-full h-[440px] sm:h-[clamp(305px,58vh,420px)] overflow-hidden bg-black mb-4 sm:mb-5 group/hero select-none touch-pan-y isolate [contain:layout_paint]"
      onMouseEnter={() => {
        setIsHovered(true);
      }}
      onMouseMove={() => {
        setIsHovered((prev) => (prev ? prev : true));
      }}
      onMouseLeave={() => {
        setIsHovered(false);
      }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* Keep every slide permanently mounted inside the fixed-height banner so switching NEVER shifts page scroll */}
      {slides.map((item, idx) => {
        const isActive = idx === activeIndex;
        const isExiting = exitingState?.idx === idx;
        const hasHdBg = Boolean(item.background_image) && !isLowResThumb(item.background_image);
        const mobileBase =
          item.poster && !isLowResThumb(item.poster)
            ? item.poster
            : hasHdBg
              ? item.background_image || ''
              : item.poster || item.background_image || '';
        const desktopBase = hasHdBg
          ? item.background_image || ''
          : item.background_image || item.poster || '';

        const mobileArtwork = bgProxyRetry[`m-${item.id}`] ? toProxiedUrl(mobileBase) : mobileBase;
        const desktopArtwork = bgProxyRetry[`d-${item.id}`] ? toProxiedUrl(desktopBase) : desktopBase;

        const animeType = item.terms_by_type?.type?.[0] || 'TV';
        const cleanName = getCleanDisplayTitle(item);
        const rawLogo = item.clear_logo || '';
        const effectiveLogo = logoProxyRetry[item.id] ? toProxiedUrl(rawLogo) : rawLogo;
        const hasClearLogo = Boolean(effectiveLogo) && !logoErrors[item.id];
        const bookmarked = !!bookmarkedMap[item.id];

        const layerClass = isExiting
          ? 'z-20 opacity-0 pointer-events-none animate-telegram-out'
          : isActive
            ? 'z-10 opacity-100 scale-100 pointer-events-auto transition-[opacity,transform] duration-[580ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[opacity,transform]'
            : 'z-0 opacity-0 scale-[1.015] pointer-events-none';

        return (
          <div
            key={`spotlight-layer-${item.id}`}
            aria-hidden={!isActive}
            className={`absolute inset-0 w-full h-full ${layerClass}`}
          >
            {/* Full-Bleed Crisp HD Artwork Layer */}
            <div className="absolute inset-0 z-0 overflow-hidden bg-black">
              {mobileArtwork && (
                <img
                  src={mobileArtwork}
                  alt={cleanName}
                  referrerPolicy="no-referrer"
                  decoding="async"
                  fetchPriority={isActive ? 'high' : 'auto'}
                  draggable={false}
                  onError={() => {
                    if (mobileBase && !mobileBase.startsWith('/api/anime/image-proxy') && !bgProxyRetry[`m-${item.id}`]) {
                      setBgProxyRetry((prev) => ({ ...prev, [`m-${item.id}`]: true }));
                    }
                  }}
                  className="sm:hidden w-full h-full object-cover object-[50%_20%] contrast-[1.03] saturate-110 pointer-events-none"
                />
              )}
              {desktopArtwork && (
                <img
                  src={desktopArtwork}
                  alt={cleanName}
                  referrerPolicy="no-referrer"
                  decoding="async"
                  fetchPriority={isActive ? 'high' : 'auto'}
                  draggable={false}
                  onError={() => {
                    if (desktopBase && !desktopBase.startsWith('/api/anime/image-proxy') && !bgProxyRetry[`d-${item.id}`]) {
                      setBgProxyRetry((prev) => ({ ...prev, [`d-${item.id}`]: true }));
                    }
                  }}
                  className="hidden sm:block w-full h-full object-cover object-[60%_24%] contrast-[1.03] saturate-110 pointer-events-none"
                />
              )}

              {/* Subtle top edge fade for controls */}
              <div className="absolute inset-x-0 top-0 h-14 sm:h-12 bg-gradient-to-b from-black/50 to-transparent" />
              {/* Focused lower contrast scrim leaving upper artwork sharp & clear */}
              <div className="absolute inset-0 bg-gradient-to-t from-black via-black/65 via-[30%] to-transparent" />
              {/* Left-side contrast scrim for left-aligned text & buttons */}
              <div className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/45 via-[48%] to-transparent" />
            </div>

            {/* Left-Aligned Lower Spotlight Content inside Fixed Frame */}
            <div className="relative z-10 w-full h-full px-4 sm:px-6 lg:px-10 xl:px-12 pt-16 sm:pt-5 pb-9 sm:pb-8 flex flex-col items-start text-left justify-end">
              <div className="w-full max-w-xl flex flex-col items-start text-left">
                {/* Compact Metadata Line */}
                <div className="inline-flex flex-wrap items-center justify-start gap-x-2 gap-y-0.5 px-2.5 py-0.5 sm:py-1 rounded-lg bg-black/65 text-xs sm:text-[11px] font-semibold tracking-wide text-slate-200 mb-2 shadow-sm">
                  {item.is_adult && (
                    <>
                      <span className="px-1.5 py-0.5 rounded bg-red-600 text-white font-mono font-extrabold text-[10px] leading-none">
                        18+
                      </span>
                      <span aria-hidden="true" className="text-slate-500">·</span>
                    </>
                  )}
                  {item.score && (
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums text-emerald-400 font-bold">
                      <Star className="w-3.5 h-3.5 sm:w-3 sm:h-3 fill-emerald-400 text-emerald-400" />
                      {item.score}
                    </span>
                  )}
                  {item.score && <span aria-hidden="true" className="text-slate-500">·</span>}
                  <span className="uppercase font-bold text-white">{animeType}</span>
                  {item.year && (
                    <>
                      <span aria-hidden="true" className="text-slate-500">·</span>
                      <span className="font-mono tabular-nums text-emerald-300 font-semibold">{item.year}</span>
                    </>
                  )}
                  {item.episodes && (
                    <>
                      <span aria-hidden="true" className="text-slate-500">·</span>
                      <span className="font-mono tabular-nums text-slate-300">{item.episodes} Ep</span>
                    </>
                  )}
                </div>

                {/* Anime Logo + Clean Name Pairing (always rendered & real-time updated) */}
                {hasClearLogo ? (
                  <div className="flex flex-col items-start justify-center mb-2 max-w-full">
                    <img
                      src={effectiveLogo}
                      alt={`${cleanName} logo`}
                      referrerPolicy="no-referrer"
                      draggable={false}
                      onError={() => {
                        if (rawLogo && !rawLogo.startsWith('/api/anime/image-proxy') && !logoProxyRetry[item.id]) {
                          setLogoProxyRetry((prev) => ({ ...prev, [item.id]: true }));
                        } else {
                          setLogoErrors((prev) => ({ ...prev, [item.id]: true }));
                        }
                      }}
                      className="max-h-[68px] sm:max-h-[56px] md:max-h-[60px] lg:max-h-[66px] w-auto max-w-[240px] sm:max-w-[270px] lg:max-w-[290px] object-contain object-left drop-shadow-[0_6px_22px_rgba(0,0,0,0.92)] pointer-events-none"
                    />
                    <h1 className="mt-1.5 text-sm sm:text-[15px] font-bold tracking-wide text-white/95 [text-wrap:balance] drop-shadow-[0_2px_10px_rgba(0,0,0,0.95)] max-w-xl line-clamp-1">
                      {cleanName}
                    </h1>
                  </div>
                ) : (
                  <div className="flex flex-col items-start justify-center mb-2 max-w-full">
                    <div className="inline-flex items-center gap-1.5 mb-1.5 px-2 py-0.5 rounded-lg bg-black/55 border border-emerald-400/35 shadow-md">
                      <span className="w-4 h-4 rounded bg-emerald-500 flex items-center justify-center text-black font-mono font-extrabold text-[9px]">
                        {getTitleMonogram(cleanName)}
                      </span>
                      <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-300">
                        Spotlight #{idx + 1}
                      </span>
                    </div>
                    <h1 className="text-2xl sm:text-[1.65rem] lg:text-[1.95rem] font-extrabold text-white tracking-tight leading-[1.12] [text-wrap:balance] drop-shadow-[0_4px_18px_rgba(0,0,0,0.95)] max-w-xl line-clamp-2">
                      {cleanName}
                    </h1>
                  </div>
                )}

                {/* Concise Synopsis */}
                {item.description && (
                  <p className="text-slate-200/90 text-xs sm:text-[12.5px] leading-snug sm:leading-relaxed max-w-xl sm:max-w-lg line-clamp-2 mb-3.5 sm:mb-3 drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
                    {item.description}
                  </p>
                )}

                {/* Left-Aligned Action Buttons Row */}
                <div className="w-full max-w-[345px] flex items-center justify-start gap-2">
                  <button
                    type="button"
                    tabIndex={isActive ? 0 : -1}
                    onClick={() => goToWatch(item.id, 1)}
                    className="flex-1 min-h-[42px] sm:min-h-[38px] flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-xs uppercase tracking-wider rounded-xl sm:rounded-lg shadow-lg shadow-emerald-500/25 transition-all active:scale-[0.98] whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-black shrink-0" />
                    <span>Watch Now</span>
                  </button>

                  <button
                    type="button"
                    tabIndex={isActive ? 0 : -1}
                    onClick={() => goToAnime(item.id)}
                    className="flex-1 min-h-[42px] sm:min-h-[38px] flex items-center justify-center gap-1.5 px-4 py-2 bg-black/70 hover:bg-black/85 border border-white/25 text-white font-bold text-xs uppercase tracking-wider rounded-xl sm:rounded-lg transition-all active:scale-[0.98] whitespace-nowrap cursor-pointer"
                  >
                    <Info className="w-3.5 h-3.5 shrink-0" />
                    <span>Details</span>
                  </button>

                  <button
                    type="button"
                    tabIndex={isActive ? 0 : -1}
                    onClick={() => handleBookmark(item)}
                    aria-label={bookmarked ? `Remove ${cleanName} from watchlist` : `Save ${cleanName} to watchlist`}
                    title={bookmarked ? 'Bookmarked' : 'Save to Watchlist'}
                    className={`min-h-[42px] min-w-[42px] sm:min-h-[38px] sm:min-w-[38px] flex items-center justify-center rounded-xl sm:rounded-lg border transition-all active:scale-95 shrink-0 cursor-pointer ${
                      bookmarked
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                        : 'bg-black/70 border-white/25 text-slate-200 hover:text-white hover:bg-black/85'
                    }`}
                  >
                    {bookmarked ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}

      {/* Telegram-style Dust Particle Overlay Canvas (Strictly inside banner) */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="absolute inset-0 w-full h-full z-30 pointer-events-none"
      />

      {/* Top-Right Slide Controls (Mobile & PC) */}
      {slides.length > 1 && (
        <>
          <div className="absolute top-3.5 right-3.5 sm:top-3.5 sm:right-5 z-40 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                goToSlide(activeIndex - 1, -1);
                scheduleResume(3000);
              }}
              aria-label="Previous spotlight anime"
              className="min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-xl sm:rounded-lg bg-black/55 hover:bg-emerald-500 text-white hover:text-black border border-white/15 backdrop-blur-md transition-all active:scale-95 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                goToSlide(activeIndex + 1, 1);
                scheduleResume(3000);
              }}
              aria-label="Next spotlight anime"
              className="min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-xl sm:rounded-lg bg-black/55 hover:bg-emerald-500 text-white hover:text-black border border-white/15 backdrop-blur-md transition-all active:scale-95 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Slide Progress Indicators */}
          <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5">
            {slides.map((s, idx) => (
              <button
                key={`dot-${s.id}-${idx}`}
                type="button"
                onClick={() => {
                  const dir: 1 | -1 = idx >= activeIndex ? 1 : -1;
                  goToSlide(idx, dir);
                  scheduleResume(3000);
                }}
                aria-label={`Show spotlight ${idx + 1}: ${s.title}`}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                  idx === activeIndex
                    ? 'w-7 bg-emerald-400'
                    : 'w-2.5 bg-white/30 hover:bg-white/60'
                }`}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
};
