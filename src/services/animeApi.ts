import { AnimeItem, AnimeSeriesDetail, AnimeSeasonEntry, AniSkipResponse } from '../types/anime';

export const DIRECT_API_BASE_URL = 'https://anikotoapi.site';
export const LOCAL_PROXY_BASE_URL = '/api/anikoto';
export const ANISKIP_BASE_URL = 'https://api.aniskip.com/v2/skip-times';

const CUSTOM_API_KEY = 'anistream_api_endpoint';

export function getCustomApiEndpoint(): string {
  try {
    return localStorage.getItem(CUSTOM_API_KEY) || '';
  } catch {
    return '';
  }
}

export function setCustomApiEndpoint(url: string): void {
  try {
    if (!url.trim()) {
      localStorage.removeItem(CUSTOM_API_KEY);
    } else {
      localStorage.setItem(CUSTOM_API_KEY, url.trim().replace(/\/+$/, ''));
    }
    // Clear cache when endpoint changes
    cache.clear();
  } catch (e) {
    console.error('Failed to save API endpoint:', e);
  }
}

// In-memory cache to prevent hitting AniKotoAPI 60 req / 120s limit
interface CacheEntry<T> {
  data: T;
  timestamp: number;
}
const cache = new Map<string, CacheEntry<unknown>>();
const pendingRequests = new Map<string, Promise<unknown>>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export interface ApiDiagnosticsResult {
  isLocalProxyAvailable: boolean;
  isDirectApiBlockedByCors: boolean;
  activeEndpoint: string;
  aniSkipStatus: 'ok' | 'error';
  errorMessage?: string;
  technicalDetails?: string;
}

/**
 * Determine the best endpoint based on runtime environment:
 * 1. Custom URL set by user
 * 2. Local proxy /api/anikoto (works in dev and full-stack environments)
 * 3. Direct https://anikotoapi.site (attempted for origins that support it)
 */
export function resolveApiBaseUrl(): string {
  const custom = getCustomApiEndpoint();
  if (custom) return custom;

  // If in browser and not on GitHub Pages with static files only,
  // prefer local proxy to avoid browser CORS restrictions.
  return LOCAL_PROXY_BASE_URL;
}

export class ApiError extends Error {
  isCorsError: boolean;
  isRateLimit: boolean;
  isProxyMissing?: boolean;
  status?: number;
  endpointUrl: string;

  constructor(
    message: string,
    options: {
      isCorsError?: boolean;
      isRateLimit?: boolean;
      isProxyMissing?: boolean;
      status?: number;
      endpointUrl: string;
    }
  ) {
    super(message);
    this.name = 'ApiError';
    this.isCorsError = !!options.isCorsError;
    this.isRateLimit = !!options.isRateLimit;
    this.isProxyMissing = !!options.isProxyMissing;
    this.status = options.status;
    this.endpointUrl = options.endpointUrl;
  }
}

async function fetchWithCache<T>(path: string, ttlMs = CACHE_TTL_MS, bypassCache = false): Promise<T> {
  const cacheKey = path;
  if (bypassCache) {
    cache.delete(cacheKey);
  }
  const cached = cache.get(cacheKey);
  const now = Date.now();
  if (!bypassCache && cached && now - cached.timestamp < ttlMs) {
    return cached.data as T;
  }

  // Deduplicate in-flight requests
  if (pendingRequests.has(cacheKey)) {
    return pendingRequests.get(cacheKey) as Promise<T>;
  }

  const requestPromise = (async () => {
    const customEndpoint = getCustomApiEndpoint();
    const primaryBase = customEndpoint || LOCAL_PROXY_BASE_URL;
    const directBase = DIRECT_API_BASE_URL;

    // Helper to attempt fetch with timeout
    const tryFetch = async (baseUrl: string) => {
      const fullUrl = `${baseUrl}${path}`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);

      try {
        const response = await fetch(fullUrl, {
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
          },
        });
        clearTimeout(timeoutId);

        if (response.status === 429) {
          throw new ApiError('Rate limit exceeded (AniKotoAPI max 60 req/2min). Please wait a moment.', {
            isRateLimit: true,
            status: 429,
            endpointUrl: fullUrl,
          });
        }

        const contentType = (response.headers.get('content-type') || '').toLowerCase();
        if (!response.ok) {
          let errMessage = `API returned HTTP ${response.status}: ${response.statusText}`;
          let isProxyMissing = false;
          if (contentType.includes('application/json')) {
            const errJson = await response.json().catch(() => null);
            if (errJson?.error) errMessage = errJson.error;
          } else if (response.status === 404 && baseUrl === LOCAL_PROXY_BASE_URL) {
            isProxyMissing = true;
          }
          throw new ApiError(errMessage, {
            status: response.status,
            isProxyMissing,
            endpointUrl: fullUrl,
          });
        }

        if (!contentType.includes('application/json') && baseUrl === LOCAL_PROXY_BASE_URL) {
          throw new ApiError('Local API proxy returned unexpected non-JSON response', {
            status: response.status,
            isProxyMissing: true,
            endpointUrl: fullUrl,
          });
        }

        const json = await response.json();
        return json as T;
      } catch (err: any) {
        clearTimeout(timeoutId);
        if (err instanceof ApiError) throw err;

        if (err?.name === 'AbortError') {
          throw new ApiError('Request timed out while waiting for the anime server.', {
            endpointUrl: fullUrl,
          });
        }

        const isCrossOrigin = baseUrl.startsWith('http') && !baseUrl.startsWith(window.location.origin);
        const isCors =
          isCrossOrigin &&
          err?.name === 'TypeError' &&
          (err.message.includes('fetch') || err.message.includes('NetworkError'));

        throw new ApiError(
          isCors
            ? 'Browser CORS restriction: Upstream server does not provide Access-Control-Allow-Origin headers to web browsers.'
            : err?.message || 'Network request failed',
          {
            isCorsError: isCors,
            endpointUrl: fullUrl,
          }
        );
      }
    };

    try {
      // 1. Try configured / local proxy
      const data = await tryFetch(primaryBase);
      cache.set(cacheKey, { data, timestamp: Date.now() });
      return data;
    } catch (primaryErr: any) {
      // Only fall back to direct upstream if local Express proxy route doesn't exist at all (e.g., static hosting)
      if (primaryBase !== directBase && !customEndpoint && primaryErr?.isProxyMissing) {
        try {
          const directData = await tryFetch(directBase);
          cache.set(cacheKey, { data: directData, timestamp: Date.now() });
          return directData;
        } catch (directErr: any) {
          throw directErr;
        }
      }
      throw primaryErr;
    } finally {
      pendingRequests.delete(cacheKey);
    }
  })();

  pendingRequests.set(cacheKey, requestPromise);
  return requestPromise;
}

export interface RecentAnimeResponse {
  ok: boolean;
  anikoto_domains?: string[];
  data: AnimeItem[];
  pagination: {
    page: number;
    per_page: number;
    total: number;
    total_pages: number;
  };
}

export interface SeriesDetailResponse {
  ok: boolean;
  anikoto_domains?: string[];
  data: {
    anime: AnimeItem;
    episodes: AnimeSeriesDetail['episodes'];
  };
}

export interface AnimeCatalogDiagnostics {
  requestUrl: string;
  status: number;
  loadedCount: number;
  matchCount: number;
  query: string;
  genre: string;
  type?: string;
  year?: string;
  statusFilter?: string;
  season?: string;
  audio?: string;
  sort?: string;
  didYouMean?: string;
  sampleTitleFields?: Array<{
    id: number;
    title: string;
    alternative?: string;
    titles?: string;
    genres?: string[];
  }>;
}

export interface AnimeCatalogResponse {
  ok: boolean;
  data: AnimeItem[];
  pagination: {
    page: number;
    per_page: number;
    total: number;
    total_pages: number;
  };
  diagnostics?: AnimeCatalogDiagnostics;
}

export interface CatalogFilterParams {
  keyword?: string;
  genre?: string | string[];
  type?: string;
  year?: string;
  status?: string;
  season?: string;
  audio?: string;
  sort?: string;
  page?: number;
}

export async function searchAnimeCatalog(
  filters: CatalogFilterParams | string = '',
  genre: string | string[] = 'All',
  page = 1,
  signal?: AbortSignal
): Promise<AnimeCatalogResponse> {
  const params = new URLSearchParams();

  if (typeof filters === 'string') {
    if (filters.trim()) params.append('keyword', filters.trim());
    const genreVal = Array.isArray(genre) ? genre.filter((g) => g && g !== 'All').join(',') : genre;
    if (genreVal && genreVal !== 'All') params.append('genre', genreVal);
    params.append('page', String(page));
  } else {
    if (filters.keyword?.trim()) params.append('keyword', filters.keyword.trim());
    const genreVal = Array.isArray(filters.genre)
      ? filters.genre.filter((g) => g && g !== 'All').join(',')
      : filters.genre;
    if (genreVal && genreVal !== 'All') params.append('genre', genreVal);
    if (filters.type && filters.type !== 'All') params.append('type', filters.type);
    if (filters.year && filters.year !== 'All') params.append('year', filters.year);
    if (filters.status && filters.status !== 'All') params.append('status', filters.status);
    if (filters.season && filters.season !== 'All') params.append('season', filters.season);
    if (filters.audio && filters.audio !== 'All') params.append('audio', filters.audio);
    if (filters.sort && filters.sort !== 'default') params.append('sort', filters.sort);
    params.append('page', String(filters.page || 1));
  }

  const url = `/api/anime/catalog?${params.toString()}`;
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal });
    if (!res.ok) {
      throw new ApiError(`Catalog API returned HTTP ${res.status}: ${res.statusText}`, {
        status: res.status,
        endpointUrl: url,
      });
    }
    const json = await res.json();
    if (!json.ok) {
      throw new ApiError(json.error || 'Failed to search anime catalog', {
        endpointUrl: url,
      });
    }
    return json as AnimeCatalogResponse;
  } catch (err: any) {
    if (err.name === 'AbortError') {
      throw err;
    }
    if (err instanceof ApiError) throw err;
    throw new ApiError(err?.message || 'Network request failed while searching catalog', {
      endpointUrl: url,
    });
  }
}

export interface HomeCategorySection {
  genre: string;
  label: string;
  subtitle: string;
  items: AnimeItem[];
}

export interface HomeCategoriesResponse {
  ok: boolean;
  dayKey: number;
  nextRefreshAt: number;
  sections: HomeCategorySection[];
}

const HOME_CATS_STORAGE_KEY = 'anistream_daily_home_categories_v2';

export async function fetchHomeCategories(forceShuffle = false): Promise<HomeCategoriesResponse> {
  const currentDayKey = Math.floor(Date.now() / (24 * 60 * 60 * 1000));

  if (!forceShuffle) {
    try {
      const raw = localStorage.getItem(HOME_CATS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as HomeCategoriesResponse;
        if (parsed && parsed.dayKey === currentDayKey && Array.isArray(parsed.sections) && parsed.sections.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Ignore storage errors
    }
  }

  const url = forceShuffle ? '/api/anime/home-categories?shuffle=1' : '/api/anime/home-categories';
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    throw new ApiError(`Failed to load daily categories (HTTP ${res.status})`, {
      status: res.status,
      endpointUrl: url,
    });
  }
  const data = (await res.json()) as HomeCategoriesResponse;
  if (!forceShuffle && data.ok && data.sections?.length > 0) {
    try {
      localStorage.setItem(HOME_CATS_STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore quota errors
    }
  }
  return data;
}

export async function fetchRecentAnime(page = 1, perPage = 24): Promise<RecentAnimeResponse> {
  const path = `/recent-anime?page=${page}&per_page=${perPage}`;
  return fetchWithCache<RecentAnimeResponse>(path);
}

export async function fetchSpotlightAnime(forceFresh = false): Promise<AnimeItem[]> {
  const cacheKey = '__spotlight_anime__';
  if (!forceFresh) {
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < 3 * 60 * 1000) {
      return cached.data as AnimeItem[];
    }
  }
  try {
    const url = forceFresh ? '/api/anime/spotlight?fresh=1' : '/api/anime/spotlight';
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    const json = await res.json();
    const items = Array.isArray(json?.data) ? (json.data as AnimeItem[]) : [];
    if (items.length > 0) {
      cache.set(cacheKey, { data: items, timestamp: Date.now() });
    }
    return items;
  } catch {
    return [];
  }
}

export interface AnimeArtworkData {
  id: number;
  ani_id?: string;
  mal_id?: string;
  clean_title?: string;
  clear_logo?: string;
  background_image?: string;
  poster?: string;
  is_adult?: boolean;
  genres?: string[];
  updatedAt?: number;
}

export async function fetchAnimeArtwork(params: {
  id?: number;
  title: string;
  alternative?: string;
  aniId?: string | number;
  malId?: string | number;
  year?: number;
  fresh?: boolean;
  signal?: AbortSignal;
}): Promise<AnimeArtworkData | null> {
  try {
    const qs = new URLSearchParams();
    if (params.id) qs.set('id', String(params.id));
    if (params.title) qs.set('title', params.title);
    if (params.alternative) qs.set('alternative', params.alternative);
    if (params.aniId) qs.set('aniId', String(params.aniId));
    if (params.malId) qs.set('malId', String(params.malId));
    if (params.year) qs.set('year', String(params.year));
    if (params.fresh) qs.set('fresh', '1');

    const res = await fetch(`/api/anime/artwork?${qs.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: params.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.ok && json?.data ? (json.data as AnimeArtworkData) : null;
  } catch {
    return null;
  }
}

export async function fetchSeriesDetail(seriesId: number | string, bypassCache = false): Promise<AnimeSeriesDetail> {
  const path = `/series/${seriesId}`;
  const response = await fetchWithCache<SeriesDetailResponse>(path, CACHE_TTL_MS, bypassCache);
  if (!response.ok || !response.data) {
    throw new ApiError('Anime series not found or unavailable in AniKoto catalog', {
      endpointUrl: path,
    });
  }
  return {
    anime: response.data.anime,
    episodes: response.data.episodes || [],
  };
}

export interface EpisodeMetaItem {
  title?: string;
  description?: string;
  thumbnail?: string;
  airDate?: string;
}

export async function fetchEpisodeMetadata(params: {
  aniId?: string | number;
  malId?: string | number;
  title?: string;
  signal?: AbortSignal;
}): Promise<Record<number, EpisodeMetaItem>> {
  try {
    const qs = new URLSearchParams();
    if (params.aniId) qs.set('aniId', String(params.aniId));
    if (params.malId) qs.set('malId', String(params.malId));
    if (params.title) qs.set('title', params.title);

    const res = await fetch(`/api/anime/episode-meta?${qs.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: params.signal,
    });
    if (!res.ok) return {};
    const json = await res.json();
    return json?.ok && json?.episodes ? (json.episodes as Record<number, EpisodeMetaItem>) : {};
  } catch {
    return {};
  }
}

export async function fetchAnimeSeasons(params: {
  animeId: number;
  title: string;
  alternative?: string;
  aniId?: string | number;
  malId?: string | number;
  year?: number;
  signal?: AbortSignal;
}): Promise<AnimeSeasonEntry[]> {
  const qs = new URLSearchParams();
  qs.set('animeId', String(params.animeId));
  if (params.title) qs.set('title', params.title);
  if (params.alternative) qs.set('alternative', params.alternative);
  if (params.aniId) qs.set('aniId', String(params.aniId));
  if (params.malId) qs.set('malId', String(params.malId));
  if (params.year) qs.set('year', String(params.year));

  const cacheKey = `seasons:${params.animeId}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < 15 * 60 * 1000) {
    return cached.data as AnimeSeasonEntry[];
  }

  try {
    const res = await fetch(`/api/anime/seasons?${qs.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: params.signal,
    });
    if (!res.ok) return [];
    const json = await res.json();
    const seasons = Array.isArray(json?.seasons) ? (json.seasons as AnimeSeasonEntry[]) : [];
    cache.set(cacheKey, { data: seasons, timestamp: Date.now() });
    return seasons;
  } catch {
    return [];
  }
}

export interface SubtitleTrack {
  file: string;
  label: string;
  kind?: string;
  default?: boolean;
}

export interface ResolvedStreamData {
  ok: boolean;
  streamUrl: string;
  masterM3u8Url: string;
  embedUrl?: string;
  tracks: SubtitleTrack[];
  intro?: { start: number; end: number } | null;
  outro?: { start: number; end: number } | null;
  server?: number;
  dataId?: string;
  realId?: string;
  error?: string;
}

/**
 * Resolves a direct HLS M3U8 stream from AniKoto provider embed URL
 */
export async function resolveEpisodeDirectStream(embedUrl: string): Promise<ResolvedStreamData> {
  if (!embedUrl) {
    throw new Error('No embed URL provided for stream resolution');
  }
  const res = await fetch(`/api/player/resolve?embedUrl=${encodeURIComponent(embedUrl)}`);
  if (!res.ok) {
    const errorJson = await res.json().catch(() => null);
    throw new Error(errorJson?.error || `Failed to resolve stream (HTTP ${res.status})`);
  }
  return res.json();
}

export interface AniPmResolveResult {
  ok: boolean;
  available: boolean;
  anilistId?: number;
  malId?: number;
  title?: string;
  episodeNumber: number;
  episodeTitle?: string | null;
  totalEpisodes?: number;
  subAvailable: boolean;
  dubAvailable: boolean;
  effectiveLang?: 'sub' | 'dub';
  embedUrls?: {
    sub?: string;
    dub?: string;
  };
  reason?: string;
  error?: string;
}

/**
 * Resolves an AniStream series + episode to ani.pm's official AniList ID & embed URL
 * via documented Partner REST API endpoints (/api/partner/v1/lookup, /titles, /series).
 * Never extracts direct video/HLS streams.
 */
export async function resolveAniPmEpisode(params: {
  anilistId?: string | number;
  malId?: string | number;
  title?: string;
  alternative?: string;
  year?: number | string;
  episode: number;
  lang: 'sub' | 'dub';
  signal?: AbortSignal;
}): Promise<AniPmResolveResult> {
  const qs = new URLSearchParams();
  if (params.anilistId) qs.set('anilistId', String(params.anilistId));
  if (params.malId) qs.set('malId', String(params.malId));
  if (params.title) qs.set('title', params.title);
  if (params.alternative) qs.set('alternative', params.alternative);
  if (params.year) qs.set('year', String(params.year));
  qs.set('episode', String(params.episode));
  qs.set('lang', params.lang);

  const res = await fetch(`/api/anipm/resolve?${qs.toString()}`, {
    headers: { Accept: 'application/json' },
    signal: params.signal,
  });

  if (!res.ok) {
    const errorJson = await res.json().catch(() => null);
    throw new Error(errorJson?.error || `ani.pm resolver returned HTTP ${res.status}`);
  }

  return res.json();
}

export interface AniPmStreamData {
  ok: boolean;
  available: boolean;
  anilistId?: number;
  title?: string;
  episodeNumber: number;
  masterM3u8Url?: string;
  streamUrl?: string;
  tracks: SubtitleTrack[];
  subAvailable: boolean;
  dubAvailable: boolean;
  intro?: { start: number; end: number } | null;
  outro?: { start: number; end: number } | null;
  reason?: string;
  error?: string;
}

/**
 * Resolves a direct ad-free HLS stream + proxied VTT subtitles for ani.pm Custom HTML5 Player.
 */
export async function resolveAniPmDirectStream(params: {
  anilistId?: string | number;
  malId?: string | number;
  title?: string;
  alternative?: string;
  year?: number | string;
  episode: number;
  signal?: AbortSignal;
}): Promise<AniPmStreamData> {
  const qs = new URLSearchParams();
  if (params.anilistId) qs.set('anilistId', String(params.anilistId));
  if (params.malId) qs.set('malId', String(params.malId));
  if (params.title) qs.set('title', params.title);
  if (params.alternative) qs.set('alternative', params.alternative);
  if (params.year) qs.set('year', String(params.year));
  qs.set('episode', String(params.episode));

  const res = await fetch(`/api/anipm/stream?${qs.toString()}`, {
    headers: { Accept: 'application/json' },
    signal: params.signal,
  });

  if (!res.ok) {
    const errorJson = await res.json().catch(() => null);
    throw new Error(errorJson?.error || `ani.pm Custom stream resolver returned HTTP ${res.status}`);
  }

  return res.json();
}

export interface ReAnimeServerEntry {
  serverName: string;
  subUrl?: string;
  dubUrl?: string;
  hardsub: boolean;
  softsub: boolean;
}

export interface ReAnimeResolveResult {
  ok: boolean;
  available: boolean;
  anilistId?: number;
  title?: string;
  episodeNumber: number;
  servers: ReAnimeServerEntry[];
  subAvailable: boolean;
  dubAvailable: boolean;
  effectiveLang?: 'sub' | 'dub';
  selectedServer?: string;
  reason?: string;
  error?: string;
}

export async function resolveReAnimeEpisode(params: {
  anilistId?: string | number;
  malId?: string | number;
  title?: string;
  alternative?: string;
  year?: number | string;
  episode: number;
  lang: 'sub' | 'dub';
  signal?: AbortSignal;
}): Promise<ReAnimeResolveResult> {
  const qs = new URLSearchParams();
  if (params.anilistId) qs.set('anilistId', String(params.anilistId));
  if (params.malId) qs.set('malId', String(params.malId));
  if (params.title) qs.set('title', params.title);
  if (params.alternative) qs.set('alternative', params.alternative);
  if (params.year) qs.set('year', String(params.year));
  qs.set('episode', String(params.episode));
  qs.set('lang', params.lang);

  const res = await fetch(`/api/reanime/resolve?${qs.toString()}`, {
    headers: { Accept: 'application/json' },
    signal: params.signal,
  });

  if (!res.ok) {
    const errorJson = await res.json().catch(() => null);
    throw new Error(errorJson?.error || `ReAnime resolver returned HTTP ${res.status}`);
  }

  return res.json();
}

export interface ReAnimeStreamData {
  ok: boolean;
  available: boolean;
  useOriginalPlayer?: boolean;
  anilistId?: number;
  title?: string;
  episodeNumber: number;
  serverName?: string;
  servers: ReAnimeServerEntry[];
  masterM3u8Url?: string;
  streamUrl?: string;
  tracks: SubtitleTrack[];
  subAvailable: boolean;
  dubAvailable: boolean;
  intro?: { start: number; end: number } | null;
  outro?: { start: number; end: number } | null;
  reason?: string;
  error?: string;
}

export async function resolveReAnimeDirectStream(params: {
  embedUrl?: string;
  anilistId?: string | number;
  malId?: string | number;
  title?: string;
  alternative?: string;
  year?: number | string;
  episode: number;
  lang: 'sub' | 'dub';
  server?: string;
  signal?: AbortSignal;
}): Promise<ReAnimeStreamData> {
  const qs = new URLSearchParams();
  if (params.embedUrl) qs.set('embedUrl', params.embedUrl);
  if (params.anilistId) qs.set('anilistId', String(params.anilistId));
  if (params.malId) qs.set('malId', String(params.malId));
  if (params.title) qs.set('title', params.title);
  if (params.alternative) qs.set('alternative', params.alternative);
  if (params.year) qs.set('year', String(params.year));
  qs.set('episode', String(params.episode));
  qs.set('lang', params.lang);
  if (params.server) qs.set('server', params.server);

  const res = await fetch(`/api/reanime/stream?${qs.toString()}`, {
    headers: { Accept: 'application/json' },
    signal: params.signal,
  });

  if (!res.ok) {
    const errorJson = await res.json().catch(() => null);
    throw new Error(errorJson?.error || `ReAnime stream resolver returned HTTP ${res.status}`);
  }

  return res.json();
}

/**
 * Handle HTTP 410 or expired stream URLs by fetching a fresh series detail from AniKotoAPI
 */
export async function refreshEpisodeSource(seriesId: number | string, episodeNumber: number): Promise<{
  episode: AnimeSeriesDetail['episodes'][0] | null;
  detail: AnimeSeriesDetail;
}> {
  const freshDetail = await fetchSeriesDetail(seriesId, true);
  const freshEpisode =
    freshDetail.episodes.find((ep) => ep.number === episodeNumber) || freshDetail.episodes[0] || null;
  return {
    episode: freshEpisode,
    detail: freshDetail,
  };
}

/**
 * Verified AniSkip query for intro (op) and outro (ed) timestamps.
 * Uses MAL ID (from AniKotoAPI's mal_id property) and episode number.
 * Never guesses timestamps if not returned.
 */
export async function fetchVerifiedSkipTimes(
  malId: string | number | undefined,
  episodeNumber: number,
  episodeLength = 0
): Promise<AniSkipResponse> {
  if (!malId || String(malId) === '0') {
    return { found: false, message: 'No MAL ID associated with series' };
  }

  const url = `${ANISKIP_BASE_URL}/${malId}/${episodeNumber}?types=op&types=ed&episodeLength=${episodeLength}`;
  try {
    const cached = cache.get(url);
    if (cached && Date.now() - cached.timestamp < 10 * 60 * 1000) {
      return cached.data as AniSkipResponse;
    }
    const res = await fetch(url);
    if (!res.ok) {
      return { found: false, message: 'Verified skip metadata unavailable' };
    }
    const data = await res.json();
    cache.set(url, { data, timestamp: Date.now() });
    return data;
  } catch (err) {
    return { found: false, message: 'Verified skip metadata unavailable' };
  }
}

/**
 * Multi-page aggregator for Explore & Search
 */
export async function searchAndFilterAnime(query: string, genre?: string, page = 1): Promise<{
  results: AnimeItem[];
  total: number;
}> {
  const primary = await fetchRecentAnime(page, 24);
  let pool = [...(primary.data || [])];

  if (query.trim() && page === 1) {
    try {
      const page2 = await fetchRecentAnime(2, 24);
      pool = [...pool, ...(page2.data || [])];
    } catch {
      // Continue with primary page
    }
  }

  let filtered = pool;

  if (query.trim()) {
    const q = query.toLowerCase().trim();
    filtered = filtered.filter((item) => {
      const titleMatch = item.title?.toLowerCase().includes(q);
      const altMatch = item.alternative?.toLowerCase().includes(q);
      const titlesMatch = item.titles?.toLowerCase().includes(q);
      const nativeMatch = item.native?.toLowerCase().includes(q);
      const descMatch = item.description?.toLowerCase().includes(q);
      return titleMatch || altMatch || titlesMatch || nativeMatch || descMatch;
    });
  }

  if (genre && genre !== 'All') {
    const targetGenre = genre.toLowerCase();
    filtered = filtered.filter((item) => {
      const genres = item.terms_by_type?.genre || [];
      return genres.some((g) => g.toLowerCase() === targetGenre);
    });
  }

  return {
    results: filtered,
    total: primary.pagination?.total || filtered.length,
  };
}

/**
 * Diagnose connectivity to AniKotoAPI, CORS restrictions, and AniSkip
 */
export async function runApiDiagnostics(): Promise<ApiDiagnosticsResult> {
  const result: ApiDiagnosticsResult = {
    isLocalProxyAvailable: false,
    isDirectApiBlockedByCors: false,
    activeEndpoint: resolveApiBaseUrl(),
    aniSkipStatus: 'ok',
  };

  // Test 1: Local proxy /api/anikoto
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const proxyRes = await fetch(`${LOCAL_PROXY_BASE_URL}/recent-anime?page=1&per_page=1`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);
    if (proxyRes.ok) {
      result.isLocalProxyAvailable = true;
    }
  } catch {
    result.isLocalProxyAvailable = false;
  }

  // Test 2: Direct AniKotoAPI
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const directRes = await fetch(`${DIRECT_API_BASE_URL}/recent-anime?page=1&per_page=1`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);
    result.isDirectApiBlockedByCors = !directRes.ok;
  } catch (err: any) {
    result.isDirectApiBlockedByCors = true;
    result.technicalDetails = err?.message || 'CORS / Network block';
  }

  // Test 3: AniSkip API
  try {
    const skipRes = await fetch(`${ANISKIP_BASE_URL}/21/1?types=op&types=ed&episodeLength=1440`);
    result.aniSkipStatus = skipRes.ok ? 'ok' : 'error';
  } catch {
    result.aniSkipStatus = 'error';
  }

  return result;
}
