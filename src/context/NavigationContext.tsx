import React, { createContext, useContext, useEffect, useState } from 'react';

export type RouteName = 'landing' | 'home' | 'search' | 'anime' | 'watch' | 'bookmarks';

export interface RouteState {
  name: RouteName;
  path: string;
  params: Record<string, string>;
  query: Record<string, string>;
}

interface NavigationContextType {
  route: RouteState;
  navigate: (to: string) => void;
  goBack: () => void;
  goBackFromWatch: (animeId: number | string) => void;
  goToAnime: (id: number | string) => void;
  goToWatch: (
    animeId: number | string,
    epNumber?: number | string,
    options?: { fromContinueWatching?: boolean }
  ) => void;
  consumeContinueWatchingBypass: (animeId: number | string) => boolean;
  isAdultConfirmed: (animeId: number | string) => boolean;
  confirmAdultGate: (animeId: number | string) => void;
  goToSearch: (query: string) => void;
}

const NavigationContext = createContext<NavigationContextType | undefined>(undefined);

function parseLocation(inputPath?: string): RouteState {
  let raw = inputPath;
  if (!raw) {
    if (window.location.hash && window.location.hash.startsWith('#/')) {
      raw = window.location.hash.slice(1);
    } else {
      raw = `${window.location.pathname}${window.location.search}`;
    }
  }

  const clean = raw.replace(/^#/, '').replace(/^\/+/, '');
  const [pathname, queryString] = clean.split('?');
  const segments = pathname ? pathname.split('/').filter(Boolean) : [];

  const query: Record<string, string> = {};
  if (queryString) {
    const sp = new URLSearchParams(queryString);
    sp.forEach((value, key) => {
      query[key] = value;
    });
  }

  if (segments[0] === 'home') {
    return { name: 'home', path: clean, params: {}, query };
  }
  if (segments[0] === 'search') {
    return { name: 'search', path: clean, params: {}, query };
  }
  if (segments[0] === 'bookmarks') {
    return { name: 'bookmarks', path: clean, params: {}, query };
  }
  if (segments[0] === 'anime' && segments[1]) {
    return { name: 'anime', path: clean, params: { id: segments[1] }, query };
  }
  if (segments[0] === 'watch' && segments[1]) {
    return {
      name: 'watch',
      path: clean,
      params: { id: segments[1], ep: segments[2] || '1' },
      query,
    };
  }

  return { name: 'landing', path: '', params: {}, query };
}

function normalizeTargetUrl(to: string): string {
  const withoutHash = to.replace(/^#/, '');
  return withoutHash.startsWith('/') ? withoutHash : `/${withoutHash}`;
}

export const NavigationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [route, setRoute] = useState<RouteState>(() => {
    const initial = parseLocation();
    if (window.location.hash && window.location.hash.startsWith('#/')) {
      const cleanUrl = normalizeTargetUrl(window.location.hash.slice(1));
      try {
        window.history.replaceState(null, '', cleanUrl);
      } catch {}
    }
    return initial;
  });

  const historyStackRef = React.useRef<string[]>([
    `/${parseLocation().path}`,
  ]);
  const isGoingBackRef = React.useRef(false);
  const continueWatchingBypassRef = React.useRef<string | null>(null);
  const confirmedAdultIdsRef = React.useRef<Set<string>>(new Set());
  const watchOriginRef = React.useRef<{ animeId: string; returnPath: string } | null>(null);

  const syncFlowSessionForRoute = React.useCallback((next: RouteState) => {
    // Once the user exits anime/watch flow back to Home or browse pages, reset 18+ confirmations
    if (next.name !== 'anime' && next.name !== 'watch') {
      confirmedAdultIdsRef.current.clear();
      watchOriginRef.current = null;
    }
  }, []);

  useEffect(() => {
    const handleRouteSync = () => {
      const next = parseLocation();
      const nextPath = `/${next.path}`;
      if (!isGoingBackRef.current) {
        const stack = historyStackRef.current;
        if (stack[stack.length - 1] !== nextPath) {
          stack.push(nextPath);
          if (stack.length > 40) stack.shift();
        }
      }
      isGoingBackRef.current = false;
      syncFlowSessionForRoute(next);
      setRoute(next);
      window.scrollTo(0, 0);
    };

    const handleHashFallback = () => {
      if (window.location.hash && window.location.hash.startsWith('#/')) {
        const cleanUrl = normalizeTargetUrl(window.location.hash.slice(1));
        window.history.replaceState(null, '', cleanUrl);
        handleRouteSync();
      }
    };

    window.addEventListener('popstate', handleRouteSync);
    window.addEventListener('hashchange', handleHashFallback);
    return () => {
      window.removeEventListener('popstate', handleRouteSync);
      window.removeEventListener('hashchange', handleHashFallback);
    };
  }, [syncFlowSessionForRoute]);

  const navigate = React.useCallback(
    (to: string) => {
      const targetUrl = normalizeTargetUrl(to);
      const next = parseLocation(targetUrl);
      syncFlowSessionForRoute(next);

      const currentUrl = `${window.location.pathname}${window.location.search}`;
      if (currentUrl !== targetUrl) {
        window.history.pushState(null, '', targetUrl);
      }

      if (!isGoingBackRef.current) {
        const nextPath = `/${next.path}`;
        const stack = historyStackRef.current;
        if (stack[stack.length - 1] !== nextPath) {
          stack.push(nextPath);
          if (stack.length > 40) stack.shift();
        }
      }
      isGoingBackRef.current = false;

      setRoute(next);
      window.scrollTo(0, 0);
    },
    [syncFlowSessionForRoute]
  );

  const goBack = React.useCallback(() => {
    const current = parseLocation();
    const stack = historyStackRef.current;
    const currentAnimeMatch = current.name === 'anime' || current.name === 'watch' ? current.params.id : null;
    if (stack.length > 1) {
      stack.pop();
      // Skip back past pages of the same declined 18+ anime if user bounced anime -> watch
      while (
        stack.length > 1 &&
        currentAnimeMatch &&
        (stack[stack.length - 1].startsWith(`/anime/${currentAnimeMatch}`) ||
          stack[stack.length - 1].startsWith(`/watch/${currentAnimeMatch}`))
      ) {
        stack.pop();
      }
      const prevPath = stack[stack.length - 1] || '/home';
      isGoingBackRef.current = true;
      navigate(prevPath);
      return;
    }
    isGoingBackRef.current = true;
    navigate('/home');
  }, [navigate]);

  const goBackFromWatch = React.useCallback(
    (animeId: number | string) => {
      const targetId = String(animeId);
      const origin = watchOriginRef.current;
      if (origin && origin.animeId === targetId && origin.returnPath) {
        isGoingBackRef.current = true;
        navigate(origin.returnPath);
        return;
      }

      const stack = historyStackRef.current;
      for (let i = stack.length - 2; i >= 0; i--) {
        const entry = stack[i];
        if (!entry.startsWith(`/watch/${targetId}`)) {
          isGoingBackRef.current = true;
          navigate(entry || '/home');
          return;
        }
      }

      isGoingBackRef.current = true;
      navigate('/home');
    },
    [navigate]
  );

  const goToAnime = React.useCallback(
    (id: number | string) => {
      navigate(`/anime/${id}`);
    },
    [navigate]
  );

  const goToWatch = React.useCallback(
    (
      animeId: number | string,
      epNumber: number | string = 1,
      options?: { fromContinueWatching?: boolean }
    ) => {
      const targetAnimeId = String(animeId);
      const currentRoute = parseLocation();

      if (currentRoute.name === 'anime') {
        watchOriginRef.current = {
          animeId: targetAnimeId,
          returnPath: `/anime/${currentRoute.params.id}`,
        };
      } else if (currentRoute.name === 'watch') {
        watchOriginRef.current = {
          animeId: targetAnimeId,
          returnPath: watchOriginRef.current?.returnPath || '/home',
        };
      } else {
        const currentBrowsePath = currentRoute.path ? `/${currentRoute.path}` : '/';
        watchOriginRef.current = {
          animeId: targetAnimeId,
          returnPath: currentBrowsePath,
        };
      }

      continueWatchingBypassRef.current = options?.fromContinueWatching ? targetAnimeId : null;
      navigate(`/watch/${animeId}/${epNumber}`);
    },
    [navigate]
  );

  const consumeContinueWatchingBypass = React.useCallback((animeId: number | string): boolean => {
    if (continueWatchingBypassRef.current === String(animeId)) {
      continueWatchingBypassRef.current = null;
      return true;
    }
    return false;
  }, []);

  const isAdultConfirmed = React.useCallback((animeId: number | string): boolean => {
    return confirmedAdultIdsRef.current.has(String(animeId));
  }, []);

  const confirmAdultGate = React.useCallback((animeId: number | string) => {
    confirmedAdultIdsRef.current.add(String(animeId));
  }, []);

  const goToSearch = React.useCallback(
    (query: string) => {
      const q = query.trim();
      if (!q) {
        navigate('/home');
        return;
      }
      navigate(`/search?q=${encodeURIComponent(q)}`);
    },
    [navigate]
  );

  return (
    <NavigationContext.Provider
      value={{
        route,
        navigate,
        goBack,
        goBackFromWatch,
        goToAnime,
        goToWatch,
        consumeContinueWatchingBypass,
        isAdultConfirmed,
        confirmAdultGate,
        goToSearch,
      }}
    >
      {children}
    </NavigationContext.Provider>
  );
};

export function useNavigation() {
  const ctx = useContext(NavigationContext);
  if (!ctx) {
    throw new Error('useNavigation must be used within NavigationProvider');
  }
  return ctx;
}
