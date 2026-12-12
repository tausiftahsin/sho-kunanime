import express from 'express';
import type { Request, Response } from 'express';
import https from 'https';
import http from 'http';
import http2 from 'http2';
import { PassThrough } from 'stream';
import { URL, fileURLToPath } from 'url';
import crypto from 'crypto';
import path from 'path';
import vm from 'vm';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

// Middleware for JSON & urlencoded
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Helper: pad key/iv bytes
function padBytes(keyStr: string, targetLen: number): Buffer {
  const buf = Buffer.alloc(targetLen);
  Buffer.from(keyStr, 'utf-8').copy(buf, 0, 0, targetLen);
  return buf;
}

// Helper: base64url decode
function b64UrlDecode(t: string): Buffer {
  let s = t.replace(/-/g, '+').replace(/_/g, '/');
  const mod = s.length % 4;
  if (mod) s += '='.repeat(4 - mod);
  return Buffer.from(s, 'base64');
}

const ANIKOTOTV_BASE = 'https://anikototv.bz';
const ANIKOTO_API_BASE = 'https://anikotoapi.site';

// Circuit breaker: skip slow dead anikotoapi.site requests for 5 minutes after a failure/timeout
let anikotoApiDownUntil = 0;

function requiresHttp2Host(hostname: string, refererHint?: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === 'beta.cno.to' ||
    h === 'cno.to' ||
    h.endsWith('.cno.to') ||
    h === 'beamcube.top' ||
    h.endsWith('.beamcube.top') ||
    h === 'flashpod.top' ||
    h.endsWith('.flashpod.top') ||
    h === 'glowbulb.top' ||
    h.endsWith('.glowbulb.top') ||
    /^v\.[a-z0-9-]+\.top$/.test(h)
  ) {
    return true;
  }
  if (refererHint && refererHint.includes('cno.to') && h.endsWith('.top')) {
    return true;
  }
  return false;
}

function toHttp2RequestHeaders(
  u: URL,
  headersObj: Record<string, string>
): http2.OutgoingHttpHeaders {
  const isDotTop = u.hostname.toLowerCase().endsWith('.top');
  const h2: http2.OutgoingHttpHeaders = {
    ':method': 'GET',
    ':path': u.pathname + u.search,
    ':scheme': 'https',
    ':authority': u.host,
  };
  for (const [rawKey, val] of Object.entries(headersObj)) {
    const key = rawKey.toLowerCase();
    if (
      key === 'connection' ||
      key === 'keep-alive' ||
      key === 'transfer-encoding' ||
      key === 'upgrade' ||
      key === 'host' ||
      (isDotTop && key === 'origin')
    ) {
      continue;
    }
    h2[key] = val;
  }
  return h2;
}

function fetchHttp2Buffer(
  targetUrl: string,
  customHeaders: Record<string, string> = {},
  timeoutMs = 15000,
  redirectsLeft = 5
): Promise<{ status: number; headers: http.IncomingHttpHeaders; data: Buffer }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let client: http2.ClientHttp2Session | null = null;
    let reqStream: http2.ClientHttp2Stream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      try {
        reqStream?.destroy();
      } catch {}
      try {
        client?.close();
      } catch {}
    };

    const finishResolve = (val: { status: number; headers: http.IncomingHttpHeaders; data: Buffer }) => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve(val);
      }
    };
    const finishReject = (err: Error) => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err);
      }
    };

    try {
      const u = new URL(targetUrl);
      const isDotTop = u.hostname.toLowerCase().endsWith('.top');
      const mergedHeaders: Record<string, string> = {
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        referer: 'https://beta.cno.to/',
        ...(isDotTop ? {} : { origin: 'https://beta.cno.to' }),
        ...customHeaders,
      };

      timer = setTimeout(() => {
        const timeoutErr = new Error(`HTTP/2 upstream timeout after ${timeoutMs}ms for ${u.hostname}`);
        finishReject(timeoutErr);
      }, timeoutMs);

      client = http2.connect(u.origin);
      client.on('error', (err) => finishReject(err));

      reqStream = client.request(toHttp2RequestHeaders(u, mergedHeaders));
      reqStream.on('error', (err) => finishReject(err));

      let statusCode = 500;
      let respHeaders: http.IncomingHttpHeaders = {};

      reqStream.on('response', (headers) => {
        statusCode = Number(headers[':status'] || 200);
        const cleanHeaders: http.IncomingHttpHeaders = {};
        for (const [k, v] of Object.entries(headers)) {
          if (!k.startsWith(':') && v !== undefined) {
            cleanHeaders[k.toLowerCase()] = v as any;
          }
        }
        respHeaders = cleanHeaders;

        const locationHeader = Array.isArray(cleanHeaders.location)
          ? cleanHeaders.location[0]
          : cleanHeaders.location;

        if (statusCode >= 300 && statusCode < 400 && locationHeader && redirectsLeft > 0) {
          const redirectUrl = new URL(locationHeader, targetUrl).toString();
          try {
            assertSafeExternalUrl(redirectUrl);
          } catch (redirectErr: any) {
            finishReject(redirectErr instanceof Error ? redirectErr : new Error(String(redirectErr)));
            return;
          }
          if (!settled) {
            settled = true;
            cleanup();
            fetchBuffer(redirectUrl, customHeaders, timeoutMs, redirectsLeft - 1)
              .then(resolve)
              .catch(reject);
          }
        }
      });

      const chunks: Buffer[] = [];
      reqStream.on('data', (chunk: Buffer) => chunks.push(chunk));
      reqStream.on('end', () => {
        finishResolve({
          status: statusCode,
          headers: respHeaders,
          data: Buffer.concat(chunks),
        });
      });
      reqStream.end();
    } catch (err: any) {
      finishReject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

// Helper: fetch request with custom headers and timeout
function fetchBuffer(
  targetUrl: string,
  customHeaders: Record<string, string> = {},
  timeoutMs = 15000,
  redirectsLeft = 5
): Promise<{ status: number; headers: http.IncomingHttpHeaders; data: Buffer }> {
  try {
    const uCheck = new URL(targetUrl);
    if (
      uCheck.protocol === 'https:' &&
      requiresHttp2Host(uCheck.hostname, customHeaders.Referer || customHeaders.referer)
    ) {
      return fetchHttp2Buffer(targetUrl, customHeaders, timeoutMs, redirectsLeft);
    }
  } catch {
    // fallback to standard handling below
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishResolve = (val: { status: number; headers: http.IncomingHttpHeaders; data: Buffer }) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const finishReject = (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    try {
      const u = new URL(targetUrl);
      const isHttps = u.protocol === 'https:';
      const lib = isHttps ? https : http;

      const defaultHeaders = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Referer: 'https://megaplay.buzz/',
        Origin: 'https://megaplay.buzz',
        ...customHeaders,
      };

      const req = lib.request(
        {
          hostname: u.hostname,
          port: u.port || (isHttps ? 443 : 80),
          path: u.pathname + u.search,
          method: 'GET',
          headers: defaultHeaders,
        },
        (res) => {
          // Follow redirects
          if (
            res.statusCode &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location &&
            redirectsLeft > 0
          ) {
            res.resume();
            const redirectUrl = new URL(res.headers.location, targetUrl).toString();
            fetchBuffer(redirectUrl, customHeaders, timeoutMs, redirectsLeft - 1)
              .then(finishResolve)
              .catch(finishReject);
            return;
          }

          const chunks: Buffer[] = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            finishResolve({
              status: res.statusCode || 500,
              headers: res.headers,
              data: Buffer.concat(chunks),
            });
          });
          res.on('error', finishReject);
        }
      );

      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`Upstream timeout after ${timeoutMs}ms for ${u.hostname}`));
      });

      req.on('error', finishReject);
      req.end();
    } catch (err: any) {
      finishReject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  ) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true;
  }
  return false;
}

function assertSafeExternalUrl(rawUrl: string, allowedHosts?: string[]): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Unsupported URL scheme');
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new Error('Blocked private or local host');
  }
  if (allowedHosts && allowedHosts.length > 0) {
    const h = parsed.hostname.toLowerCase();
    const ok = allowedHosts.some((allowed) => h === allowed || h.endsWith(`.${allowed}`));
    if (!ok) {
      throw new Error(`Host ${parsed.hostname} is not allowed`);
    }
  }
  return parsed;
}

function resolveSafeReferer(rawRef: string | undefined, fallback = 'https://megaplay.buzz/'): string {
  if (!rawRef) return fallback;
  try {
    const u = new URL(rawRef);
    const h = u.hostname.toLowerCase();
    if (
      h === 'megaplay.buzz' ||
      h.endsWith('.megaplay.buzz') ||
      h === 'flixcloud.cc' ||
      h.endsWith('.flixcloud.cc') ||
      h === 'reanime.to' ||
      h.endsWith('.reanime.to') ||
      h === 'reanime.cz' ||
      h.endsWith('.reanime.cz') ||
      h === 'ani.pm' ||
      h === 'beta.cno.to' ||
      h === 'cno.to' ||
      h.endsWith('.cno.to')
    ) {
      return `${u.origin}/`;
    }
  } catch {
    // ignore invalid referer
  }
  return fallback;
}

function buildHlsProxyUrl(
  resolvedUrl: string,
  extraParams?: { ref?: string; pk?: string; flix?: string; fb?: string; vpfx?: string }
): string {
  const qs = new URLSearchParams();
  qs.set('url', resolvedUrl);
  if (extraParams?.ref) qs.set('ref', extraParams.ref);
  if (extraParams?.pk) qs.set('pk', extraParams.pk);
  if (extraParams?.flix) qs.set('flix', extraParams.flix);
  if (extraParams?.fb) qs.set('fb', extraParams.fb);
  if (extraParams?.vpfx) qs.set('vpfx', extraParams.vpfx);
  return `/api/player/hls-stream?${qs.toString()}`;
}

// Helper: rewrite m3u8 playlist lines AND URI="..." attributes (#EXT-X-KEY, #EXT-X-MEDIA, #EXT-X-MAP)
function rewriteM3u8(
  content: string,
  baseUrl: string,
  extraParams?: { ref?: string; pk?: string; flix?: string; fb?: string; vpfx?: string }
): string {
  const lines = content.split(/\r?\n/);
  const rewritten = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      if (trimmed.includes('URI="')) {
        return line.replace(/URI="([^"]+)"/g, (_match, rawUri) => {
          try {
            const resolved = new URL(rawUri, baseUrl).toString();
            return `URI="${buildHlsProxyUrl(resolved, extraParams)}"`;
          } catch {
            return `URI="${rawUri}"`;
          }
        });
      }
      return line;
    }
    try {
      const resolved = new URL(trimmed, baseUrl).toString();
      return buildHlsProxyUrl(resolved, extraParams);
    } catch {
      return line;
    }
  });
  return rewritten.join('\n');
}

// Shared caches for series metadata & AniKoto fallback endpoints
const seriesMetaCache = new Map<number, any>();
const recentAnimeCache = new Map<string, { data: any; timestamp: number }>();
const seriesDetailCache = new Map<string, { data: any; timestamp: number }>();

function stripHtmlTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

async function tryUpstreamAniKotoApi(targetPath: string): Promise<any | null> {
  if (Date.now() < anikotoApiDownUntil) {
    return null;
  }
  try {
    const upstream = await fetchBuffer(
      `${ANIKOTO_API_BASE}${targetPath}`,
      {
        Accept: 'application/json',
        Referer: ANIKOTO_API_BASE,
      },
      2500
    );
    if (upstream.status === 200) {
      const parsed = JSON.parse(upstream.data.toString('utf-8'));
      if (parsed && parsed.ok) {
        return parsed;
      }
    }
    anikotoApiDownUntil = Date.now() + 5 * 60 * 1000;
    return null;
  } catch {
    anikotoApiDownUntil = Date.now() + 5 * 60 * 1000;
    return null;
  }
}

async function fetchTooltipMeta(id: string | number) {
  const res = await fetchBuffer(
    `${ANIKOTOTV_BASE}/ajax/anime/tooltip/${id}`,
    {
      Referer: `${ANIKOTOTV_BASE}/`,
      'X-Requested-With': 'XMLHttpRequest',
    },
    6000
  );
  if (res.status !== 200) return null;
  const html = res.data.toString('utf-8');
  if (!html || !html.includes('d-title')) return null;

  const titleMatch = html.match(/class="title d-title"[^>]*data-jp="([^"]*)"[^>]*>([\s\S]*?)<\/div>/i)
    || html.match(/class="title d-title"[^>]*>([\s\S]*?)<\/div>/i);
  const alt = titleMatch && titleMatch[2] ? decodeHtmlEntities(titleMatch[1].trim()) : '';
  const title = titleMatch
    ? decodeHtmlEntities((titleMatch[2] ?? titleMatch[1]).replace(/\s+/g, ' ').trim())
    : '';
  const synopsisMatch = html.match(/<div class="synopsis">([\s\S]*?)<\/div>/i);
  const ratingMatch = html.match(/<i class="rating">([^<]+)<\/i>/i);
  const otherNamesMatch = html.match(/<span>Other names:\s*<\/span>\s*<span>([\s\S]*?)<\/span>/i);
  const scoresMatch = html.match(/<span>Scores:\s*<\/span>\s*<span>([\s\S]*?)<\/span>/i);
  const yearMatch = html.match(/<span>Year\s*:\s*<\/span>\s*<span>([\s\S]*?)<\/span>/i);
  const durationMatch = html.match(/<span>Duration:\s*<\/span>\s*<span>([\s\S]*?)<\/span>/i);
  const statusMatch = html.match(/<span>Status:\s*<\/span>\s*<span>([\s\S]*?)<\/span>/i);
  const watchMatch = html.match(/href="(https?:\/\/[^"]*\/watch\/([^"]+))"\s*class="watch"/i);
  const genres = [...html.matchAll(/href="https?:\/\/anikototv\.[^/]+\/genre\/[^"]*"[^>]*>\s*([^<]+)\s*<\/a>/gi)].map(
    (m) => decodeHtmlEntities(m[1].trim())
  );

  const yearNum = yearMatch ? parseInt(stripHtmlTags(yearMatch[1]), 10) : undefined;
  const rawScore = scoresMatch ? stripHtmlTags(scoresMatch[1]) : '';

  return {
    id: Number(id),
    title,
    alternative: alt,
    titles: otherNamesMatch ? stripHtmlTags(otherNamesMatch[1]) : alt || title,
    description: synopsisMatch ? stripHtmlTags(synopsisMatch[1]) : '',
    rating: ratingMatch ? stripHtmlTags(ratingMatch[1]) : undefined,
    score: rawScore && rawScore !== '?' ? rawScore : undefined,
    year: yearNum && !Number.isNaN(yearNum) ? yearNum : undefined,
    duration: durationMatch ? stripHtmlTags(durationMatch[1]) : undefined,
    status: statusMatch ? stripHtmlTags(statusMatch[1]) : 'Unknown',
    genres,
    is_adult: detectAdultOrEcchi({
      genres,
      rating: ratingMatch ? stripHtmlTags(ratingMatch[1]) : undefined,
    }),
    watchUrl: watchMatch ? watchMatch[1] : undefined,
    slug: watchMatch ? watchMatch[2] : undefined,
  };
}

async function fetchWatchPageMeta(watchUrl: string) {
  const res = await fetchBuffer(watchUrl, { Referer: `${ANIKOTOTV_BASE}/` }, 6000);
  if (res.status !== 200) return null;
  const html = res.data.toString('utf-8');
  const wInfoIdx = html.indexOf('id="w-info"');
  if (wInfoIdx < 0) return null;
  const block = html.slice(wInfoIdx, wInfoIdx + 6000);

  const posterMatch = block.match(/<div class="poster">[\s\S]*?<img[^>]*src="([^"]+)"/i);
  const titleMatch = block.match(/class="title d-title"[^>]*data-jp="([^"]*)"[^>]*>([\s\S]*?)<\/h1>/i);
  const namesMatch = block.match(/<div class="names[^"]*">([\s\S]*?)<\/div>/i);
  const ratingMatch = block.match(/<i class="rating">([^<]+)<\/i>/i);
  const synopsisMatch = block.match(/<div class="synopsis[^"]*">[\s\S]*?<div class="content">([\s\S]*?)<\/div>/i);
  const typeMatch = block.match(/<div>\s*Type:\s*<span>([\s\S]*?)<\/span>/i);
  const airedMatch = block.match(/<div>\s*Aired:\s*<span>([\s\S]*?)<\/span>/i);
  const statusMatch = block.match(/<div>Status:\s*<span>([\s\S]*?)<\/span>/i);
  const epCountMatch = block.match(/<div>Episodes:\s*<span>([\s\S]*?)<\/span>/i);
  const durationMatch = block.match(/<div>Duration:\s*<span>([\s\S]*?)<\/span>/i);
  const scoreAttrMatch = block.match(/data-score="([\d.]+)"/i);
  const genres = [...block.matchAll(/href="https?:\/\/anikototv\.[^/]+\/genre\/[^"]*"[^>]*>\s*([^<]+)\s*<\/a>/gi)].map(
    (m) => decodeHtmlEntities(m[1].trim())
  );

  const airedText = airedMatch ? stripHtmlTags(airedMatch[1]) : undefined;
  const yearMatch = airedText?.match(/\b(19\d{2}|20\d{2})\b/) || block.match(/year\[\]=(\d{4})/);

  return {
    poster: posterMatch ? posterMatch[1] : '',
    title: titleMatch ? decodeHtmlEntities(titleMatch[2].replace(/\s+/g, ' ').trim()) : '',
    alternative: titleMatch ? decodeHtmlEntities(titleMatch[1].trim()) : '',
    titles: namesMatch ? stripHtmlTags(namesMatch[1]) : '',
    rating: ratingMatch ? stripHtmlTags(ratingMatch[1]) : undefined,
    description: synopsisMatch ? stripHtmlTags(synopsisMatch[1]) : '',
    type: typeMatch ? stripHtmlTags(typeMatch[1]) : 'TV',
    aired: airedText,
    year: yearMatch ? parseInt(yearMatch[1], 10) : undefined,
    status: statusMatch ? stripHtmlTags(statusMatch[1]) : 'Unknown',
    episodes: epCountMatch ? stripHtmlTags(epCountMatch[1]).replace(/\D+/g, '') || undefined : undefined,
    duration: durationMatch ? stripHtmlTags(durationMatch[1]) : undefined,
    score: scoreAttrMatch && parseFloat(scoreAttrMatch[1]) > 0 ? scoreAttrMatch[1] : undefined,
    genres,
    is_adult: detectAdultOrEcchi({
      genres,
      rating: ratingMatch ? stripHtmlTags(ratingMatch[1]) : undefined,
    }),
  };
}

interface ParsedSpotlightSlide {
  slug: string;
  title?: string;
  alternative?: string;
  background_image: string;
  description: string;
  score?: string;
  year?: number;
  type?: string;
  episodes?: string;
}

function parseHomeSpotlight(html: string) {
  const slides = [...html.matchAll(/<div class="swiper-slide">([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>\s*<\/div>/gi)];
  const mapBySlug = new Map<string, ParsedSpotlightSlide>();
  for (const s of slides) {
    const chunk = s[1];
    const imgMatch = chunk.match(/<div class="cover"><img[^>]*src="([^"]+)"/i);
    const titleMatch = chunk.match(/class="[^"]*ak-title[^"]*"[^>]*(?:data-jp="([^"]*)")?[^>]*>([\s\S]*?)<\/h2>/i);
    const descMatch = chunk.match(/<div class="ak-desc">([\s\S]*?)<\/div>/i);
    const hrefMatch = chunk.match(/href="https?:\/\/[^"]*\/watch\/([^"/]+)/i);
    const scoreMatch = chunk.match(/fa-star"><\/i>([\d.]+)/i);
    const yearMatch = chunk.match(/fa-calendar"><\/i>[^\d]*(\d{4})/i);
    const typeMatch = chunk.match(/fa-play-circle"><\/i>\s*([^<\s]+)/i);
    const epMatch = chunk.match(/fa-film"><\/i>\s*(\d+)/i);
    if (hrefMatch && imgMatch) {
      mapBySlug.set(hrefMatch[1], {
        slug: hrefMatch[1],
        title: titleMatch ? stripHtmlTags(titleMatch[2]) : undefined,
        alternative: titleMatch && titleMatch[1] ? decodeHtmlEntities(titleMatch[1].trim()) : undefined,
        background_image: imgMatch[1],
        description: descMatch ? stripHtmlTags(descMatch[1]) : '',
        score: scoreMatch ? scoreMatch[1] : undefined,
        year: yearMatch ? parseInt(yearMatch[1], 10) : undefined,
        type: typeMatch ? stripHtmlTags(typeMatch[1]) : undefined,
        episodes: epMatch ? epMatch[1] : undefined,
      });
    }
  }
  return mapBySlug;
}

function cleanDisplayAnimeTitle(rawTitle: string): string {
  if (!rawTitle) return '';
  return rawTitle
    .replace(/\s*\[(Uncensored|Sub|Dub|TV)\]\s*/gi, ' ')
    .replace(/\s*\((TV|Dub|Sub|Uncensored)\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeArtworkKey(s: string): string {
  return cleanDisplayAnimeTitle(s)
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectAdultOrEcchi(params: {
  genres?: string[];
  rating?: string;
  isAdult?: boolean;
  hasAdultHtml?: boolean;
}): boolean {
  if (params.isAdult || params.hasAdultHtml) return true;
  const genres = Array.isArray(params.genres) ? params.genres : [];
  for (const g of genres) {
    const gl = String(g || '').trim().toLowerCase();
    if (
      gl === 'ecchi' ||
      gl === 'erotica' ||
      gl === 'hentai' ||
      gl === 'smut' ||
      gl === '18+' ||
      gl === 'adult'
    ) {
      return true;
    }
  }
  const rating = String(params.rating || '').trim().toLowerCase();
  if (rating) {
    if (
      /\b(?:rx|r\+|nc-?17|18\+)\b/.test(rating) ||
      rating.includes('mild nudity') ||
      rating.includes('hentai') ||
      rating.includes('adults only')
    ) {
      return true;
    }
  }
  return false;
}

function isLowResThumbnailUrl(url?: string): boolean {
  if (!url) return true;
  const u = url.toLowerCase();
  return u.includes('/thumbnail/') || u.includes('cdn.anipixcdn.co/thumbnail');
}

function isAniPixBackdropUrl(url?: string): boolean {
  if (!url) return false;
  return url.toLowerCase().includes('cdn.anipixcdn.co/background/');
}

function maybeProxyArtworkUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/api/') || trimmed.startsWith('/')) return trimmed;
  // Proxy hosts that frequently fail CORS/hotlink checks in browsers so logos & HD banners never drop
  if (/artworks\.thetvdb\.com|images\.metahub\.space|assets\.fanart\.tv|cdn\.anipixcdn\.co/i.test(trimmed)) {
    return `/api/anime/image-proxy?url=${encodeURIComponent(trimmed)}`;
  }
  return trimmed;
}

interface ArtworkHint {
  clearLogo?: string;
  bannerImage?: string;
  posterImage?: string;
  cleanTitle?: string;
  aniId?: string;
  malId?: string;
  prequelAniId?: string;
  isAdult?: boolean;
  genres?: string[];
  imdbId?: string;
}

let reanimeArtworkCache: { byKey: Map<string, ArtworkHint>; timestamp: number } | null = null;
const aniZipArtworkCache = new Map<string, { hint: ArtworkHint; timestamp: number }>();
const anilistArtworkCache = new Map<string, { hint: ArtworkHint; timestamp: number }>();
const kitsuArtworkCache = new Map<string, { hint: ArtworkHint; timestamp: number }>();
const resolvedArtworkPackageCache = new Map<string, { data: any; timestamp: number }>();
const metahubCheckCache = new Map<string, { url: string | null; timestamp: number }>();
const imageProxyCache = new Map<string, { contentType: string; data: Buffer; timestamp: number }>();
let cachedSpotlightPayload: { data: any; timestamp: number } | null = null;

async function getReAnimeArtworkMap(): Promise<Map<string, ArtworkHint>> {
  if (reanimeArtworkCache && Date.now() - reanimeArtworkCache.timestamp < 15 * 60 * 1000) {
    return reanimeArtworkCache.byKey;
  }
  const byKey = new Map<string, ArtworkHint>();
  try {
    const res = await fetchBuffer('https://reanime.to/', { Referer: 'https://reanime.to/' }, 5000);
    if (res.status === 200) {
      const html = res.data.toString('utf-8');
      const titleMatches = [...html.matchAll(/title:\{([^}]{1,500})\}/g)];

      for (let i = 0; i < titleMatches.length; i++) {
        const m = titleMatches[i];
        const titleBlock = m[1];
        const startIdx = m.index ?? 0;
        // Strictly bound slice before the next entry to avoid bleeding clearart/banner across objects
        const nextTitleIdx = i + 1 < titleMatches.length ? (titleMatches[i + 1].index ?? html.length) : html.length;
        const aheadStart = Math.max(0, startIdx - 240);
        const ahead = html.slice(aheadStart, startIdx + 40);
        const tailEnd = Math.min(nextTitleIdx, startIdx + 1450);
        const tail = html.slice(startIdx, tailEnd);
        // Stop tail at next anime_id boundary if one appears inside tail
        const nextEntryOffset = tail.slice(20).search(/anime_id:"/);
        const scopedTail = nextEntryOffset > 0 ? tail.slice(0, nextEntryOffset + 20) : tail;

        const rawBanner = scopedTail.match(/banner_image:"([^"]+)"/)?.[1] || '';
        const rawClearart = scopedTail.match(/clearart:"([^"]+)"/)?.[1] || '';
        const rawExtraLarge = scopedTail.match(/extra_large:"([^"]+)"/)?.[1] || '';
        const rawLarge = scopedTail.match(/,large:"([^"]+)"/)?.[1] || '';
        if (!rawClearart && !rawBanner && !rawExtraLarge) continue;

        const eng = titleBlock.match(/english:"([^"]+)"/)?.[1] || '';
        const rom = titleBlock.match(/romaji:"([^"]+)"/)?.[1] || '';
        const pref = titleBlock.match(/user_preferred:"([^"]+)"/)?.[1] || '';
        const aniId = ahead.match(/anilist_id:(\d+)/)?.[1] || '';

        const hint: ArtworkHint = {
          clearLogo: rawClearart || undefined,
          bannerImage: rawBanner || undefined,
          posterImage: rawExtraLarge || rawLarge || undefined,
          cleanTitle: cleanDisplayAnimeTitle(eng || pref || rom) || undefined,
          aniId: aniId || undefined,
        };

        if (aniId) {
          const prevAni = byKey.get(`ani:${aniId}`);
          byKey.set(`ani:${aniId}`, {
            clearLogo: hint.clearLogo || prevAni?.clearLogo,
            bannerImage: hint.bannerImage || prevAni?.bannerImage,
            posterImage: hint.posterImage || prevAni?.posterImage,
            cleanTitle: hint.cleanTitle || prevAni?.cleanTitle,
            aniId,
          });
        }

        for (const t of [eng, rom, pref]) {
          const nk = normalizeArtworkKey(t);
          if (nk) {
            const prev = byKey.get(`title:${nk}`);
            byKey.set(`title:${nk}`, {
              clearLogo: hint.clearLogo || prev?.clearLogo,
              bannerImage: hint.bannerImage || prev?.bannerImage,
              posterImage: hint.posterImage || prev?.posterImage,
              cleanTitle: hint.cleanTitle || prev?.cleanTitle,
              aniId: hint.aniId || prev?.aniId,
            });
          }
        }
      }
    }
  } catch {
    // Non-fatal artwork enrichment
  }
  reanimeArtworkCache = { byKey, timestamp: Date.now() };
  return byKey;
}

async function fetchAniListArtworkHint(params: {
  title?: string;
  alternative?: string;
  aniId?: string | number;
  malId?: string | number;
  year?: number;
}): Promise<ArtworkHint> {
  const aniNum = params.aniId ? Number(params.aniId) : 0;
  const malNum = params.malId ? Number(params.malId) : 0;
  const searchCandidates = Array.from(
    new Set(
      [
        cleanDisplayAnimeTitle(params.title || ''),
        cleanDisplayAnimeTitle(params.alternative || ''),
        params.title ? deriveBaseFranchiseTitle(params.title) : '',
      ].filter((s) => s && s.length >= 2)
    )
  );

  const cacheKey = aniNum > 0 ? `ani:${aniNum}` : malNum > 0 ? `mal:${malNum}` : `q:${normalizeArtworkKey(searchCandidates[0] || '')}:${params.year || ''}`;
  const cached = anilistArtworkCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < 60 * 60 * 1000) {
    return cached.hint;
  }

  const hint: ArtworkHint = {};
  try {
    let media: any = null;

    if (aniNum > 0 || malNum > 0) {
      const idQuery = `
        query ($id: Int, $idMal: Int) {
          Media(id: $id, idMal: $idMal, type: ANIME) {
            id
            idMal
            isAdult
            genres
            bannerImage
            coverImage { extraLarge large }
            title { english romaji }
            relations {
              edges {
                relationType
                node { id type format }
              }
            }
          }
        }
      `;
      const data = await queryAniListGraphQL(idQuery, aniNum > 0 ? { id: aniNum } : { idMal: malNum });
      media = data?.Media || null;
    }

    if (!media && searchCandidates.length > 0) {
      const searchQuery = `
        query ($search: String) {
          Page(page: 1, perPage: 6) {
            media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
              id
              idMal
              isAdult
              genres
              seasonYear
              startDate { year }
              bannerImage
              coverImage { extraLarge large }
              title { english romaji }
              relations {
                edges {
                  relationType
                  node { id type format }
                }
              }
            }
          }
        }
      `;
      for (const candidate of searchCandidates.slice(0, 2)) {
        const data = await queryAniListGraphQL(searchQuery, { search: candidate });
        const list = Array.isArray(data?.Page?.media) ? data.Page.media : [];
        if (list.length > 0) {
          const scored = list
            .map((m: any) => ({
              m,
              score: scoreAniListRootCandidate(m, params.title || candidate, params.alternative, params.year),
            }))
            .sort((a: any, b: any) => b.score - a.score);
          if (scored[0]?.score >= 30 || !media) {
            media = scored[0].m;
            if (scored[0].score >= 55) break;
          }
        }
      }
    }

    if (media) {
      hint.aniId = media.id ? String(media.id) : undefined;
      hint.malId = media.idMal ? String(media.idMal) : undefined;
      hint.bannerImage = media.bannerImage || undefined;
      hint.posterImage = media.coverImage?.extraLarge || media.coverImage?.large || undefined;
      hint.cleanTitle = cleanDisplayAnimeTitle(media.title?.english || media.title?.romaji || '') || undefined;
      hint.genres = Array.isArray(media.genres) ? media.genres : undefined;
      hint.isAdult = detectAdultOrEcchi({
        isAdult: Boolean(media.isAdult),
        genres: hint.genres,
      });

      const relEdges = Array.isArray(media.relations?.edges) ? media.relations.edges : [];
      const prequel =
        relEdges.find((e: any) => e?.relationType === 'PREQUEL' && e?.node?.type === 'ANIME')?.node ||
        relEdges.find((e: any) => e?.relationType === 'PARENT' && e?.node?.type === 'ANIME')?.node;
      if (prequel?.id) {
        hint.prequelAniId = String(prequel.id);
      }
    }
  } catch {
    // Non-fatal
  }

  anilistArtworkCache.set(cacheKey, { hint, timestamp: Date.now() });
  return hint;
}

async function checkMetahubLogo(imdbId?: string): Promise<string | undefined> {
  if (!imdbId || !/^tt\d+$/i.test(imdbId)) return undefined;
  const cached = metahubCheckCache.get(imdbId);
  if (cached && Date.now() - cached.timestamp < 60 * 60 * 1000) {
    return cached.url || undefined;
  }
  const url = `https://images.metahub.space/logo/medium/${imdbId}/img`;
  try {
    const res = await fetchBuffer(url, { Accept: 'image/*' }, 2500);
    const ct = String(res.headers['content-type'] || '').toLowerCase();
    if (res.status === 200 && ct.startsWith('image/') && res.data.length > 500) {
      metahubCheckCache.set(imdbId, { url, timestamp: Date.now() });
      return url;
    }
  } catch {
    // Ignore
  }
  metahubCheckCache.set(imdbId, { url: null, timestamp: Date.now() });
  return undefined;
}

async function fetchKitsuArtwork(title?: string, alternative?: string): Promise<ArtworkHint> {
  const q = cleanDisplayAnimeTitle(title || alternative || '');
  if (!q) return {};
  const key = normalizeArtworkKey(q);
  const cached = kitsuArtworkCache.get(key);
  if (cached && Date.now() - cached.timestamp < 60 * 60 * 1000) {
    return cached.hint;
  }
  const hint: ArtworkHint = {};
  try {
    const res = await fetchBuffer(
      `https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(q)}&page[limit]=3`,
      { Accept: 'application/vnd.api+json' },
      3500
    );
    if (res.status === 200) {
      const json = JSON.parse(res.data.toString('utf-8'));
      const first = Array.isArray(json?.data) ? json.data[0] : null;
      const attrs = first?.attributes;
      if (attrs) {
        hint.bannerImage = attrs.coverImage?.original || attrs.coverImage?.large || undefined;
        hint.posterImage = attrs.posterImage?.original || attrs.posterImage?.large || undefined;
      }
    }
  } catch {
    // Non-fatal
  }
  kitsuArtworkCache.set(key, { hint, timestamp: Date.now() });
  return hint;
}

async function fetchAniZipArtwork(aniId?: string | number, malId?: string | number): Promise<ArtworkHint> {
  const key = aniId ? `ani:${aniId}` : malId ? `mal:${malId}` : '';
  if (!key) return {};
  const cached = aniZipArtworkCache.get(key);
  if (cached && Date.now() - cached.timestamp < 60 * 60 * 1000) {
    return cached.hint;
  }
  const hint: ArtworkHint = {};
  try {
    const query = aniId ? `anilist_id=${aniId}` : `mal_id=${malId}`;
    const res = await fetchBuffer(
      `https://api.ani.zip/mappings?${query}`,
      { Accept: 'application/json', Referer: 'https://api.ani.zip/' },
      3500
    );
    if (res.status === 200) {
      const json = JSON.parse(res.data.toString('utf-8'));
      const images = Array.isArray(json?.images) ? json.images : [];
      const clearlogo = images.find((i: any) => String(i?.coverType || '').toLowerCase() === 'clearlogo')?.url;
      const fanart = images.find((i: any) => String(i?.coverType || '').toLowerCase() === 'fanart')?.url;
      const banner = images.find((i: any) => String(i?.coverType || '').toLowerCase() === 'banner')?.url;
      const poster = images.find((i: any) => String(i?.coverType || '').toLowerCase() === 'poster')?.url;
      hint.clearLogo = clearlogo || undefined;
      hint.bannerImage = fanart || banner || undefined;
      hint.posterImage = poster || undefined;
      hint.imdbId = json?.mappings?.imdb_id || undefined;
      if (!hint.clearLogo && hint.imdbId) {
        hint.clearLogo = await checkMetahubLogo(hint.imdbId);
      }
      if (json?.titles?.en) {
        hint.cleanTitle = cleanDisplayAnimeTitle(String(json.titles.en));
      }
    }
  } catch {
    // Non-fatal
  }
  aniZipArtworkCache.set(key, { hint, timestamp: Date.now() });
  return hint;
}

async function resolveBestAnimeArtwork(item: any, reMap?: Map<string, ArtworkHint>): Promise<any> {
  const map = reMap || (await getReAnimeArtworkMap().catch(() => new Map<string, ArtworkHint>()));

  const baseTitle = item?.title ? deriveBaseFranchiseTitle(item.title) : '';
  const candidateKeys = [
    item?.ani_id ? `ani:${item.ani_id}` : '',
    item?.title ? `title:${normalizeArtworkKey(item.title)}` : '',
    item?.alternative ? `title:${normalizeArtworkKey(item.alternative)}` : '',
    baseTitle ? `title:${normalizeArtworkKey(baseTitle)}` : '',
  ].filter(Boolean);

  let reHint: ArtworkHint | undefined;
  for (const k of candidateKeys) {
    const found = map.get(k);
    if (found) {
      reHint = {
        clearLogo: reHint?.clearLogo || found.clearLogo,
        bannerImage: reHint?.bannerImage || found.bannerImage,
        posterImage: reHint?.posterImage || found.posterImage,
        cleanTitle: reHint?.cleanTitle || found.cleanTitle,
        aniId: reHint?.aniId || found.aniId,
      };
      if (reHint.clearLogo && reHint.bannerImage) break;
    }
  }

  let aniId = item?.ani_id || reHint?.aniId;
  let malId = item?.mal_id;

  // Always resolve AniList GraphQL if we lack aniId, HD backdrop, or high-res poster
  let alHint: ArtworkHint = {};
  if (!aniId || !reHint?.bannerImage || !reHint?.posterImage || isLowResThumbnailUrl(item?.poster)) {
    alHint = await fetchAniListArtworkHint({
      title: item?.title,
      alternative: item?.alternative,
      aniId,
      malId,
      year: item?.year,
    });
    if (!aniId && alHint.aniId) aniId = alHint.aniId;
    if (!malId && alHint.malId) malId = alHint.malId;
  }

  let clearLogo = item?.clear_logo || reHint?.clearLogo;
  let zipHint: ArtworkHint = {};
  if (aniId || malId) {
    zipHint = await fetchAniZipArtwork(aniId, malId);
    if (!clearLogo && zipHint.clearLogo) {
      clearLogo = zipHint.clearLogo;
    }
  }

  // If sequel/spinoff still has no clearLogo, inherit official franchise clearLogo from prequel/root AniList entry
  let prequelZipHint: ArtworkHint = {};
  if (!clearLogo && alHint.prequelAniId) {
    const prequelRe = map.get(`ani:${alHint.prequelAniId}`);
    if (prequelRe?.clearLogo) {
      clearLogo = prequelRe.clearLogo;
    } else {
      prequelZipHint = await fetchAniZipArtwork(alHint.prequelAniId);
      if (prequelZipHint.clearLogo) {
        clearLogo = prequelZipHint.clearLogo;
      }
    }
  }

  // Fallback to Kitsu only if we still have no true HD landscape backdrop
  let kitsuHint: ArtworkHint = {};
  const hasHdBackdropCandidate = Boolean(
    reHint?.bannerImage || zipHint.bannerImage || alHint.bannerImage || prequelZipHint.bannerImage
  );
  if (!hasHdBackdropCandidate) {
    kitsuHint = await fetchKitsuArtwork(item?.title, item?.alternative);
  }

  // Strict HD quality preference for desktop banner (never keep low-res AniKoto thumbnail or 49KB webp if HD exists!)
  const existingNonThumbBg =
    item?.background_image && !isLowResThumbnailUrl(item.background_image) && !isAniPixBackdropUrl(item.background_image)
      ? item.background_image
      : undefined;

  const bestBackdropRaw =
    reHint?.bannerImage ||
    zipHint.bannerImage ||
    alHint.bannerImage ||
    kitsuHint.bannerImage ||
    prequelZipHint.bannerImage ||
    existingNonThumbBg ||
    (!isLowResThumbnailUrl(item?.background_image) ? item?.background_image : undefined);

  // Strict HD preference for poster (so mobile hero & cards avoid blurry 40KB thumbnails)
  const bestPosterRaw =
    zipHint.posterImage ||
    alHint.posterImage ||
    reHint?.posterImage ||
    kitsuHint.posterImage ||
    item?.poster;

  const cleanTitle =
    reHint?.cleanTitle ||
    alHint.cleanTitle ||
    zipHint.cleanTitle ||
    item?.clean_title ||
    cleanDisplayAnimeTitle(item?.title);

  const mergedGenres = Array.isArray(item?.terms_by_type?.genre) && item.terms_by_type.genre.length > 0
    ? item.terms_by_type.genre
    : alHint.genres || [];

  const isAdult = Boolean(item?.is_adult) || detectAdultOrEcchi({
    isAdult: alHint.isAdult,
    genres: mergedGenres,
    rating: item?.rating,
  });

  return {
    ...item,
    ani_id: aniId ? String(aniId) : item?.ani_id,
    mal_id: malId ? String(malId) : item?.mal_id,
    poster: maybeProxyArtworkUrl(bestPosterRaw) || item?.poster || '',
    background_image: maybeProxyArtworkUrl(bestBackdropRaw) || undefined,
    clear_logo: maybeProxyArtworkUrl(clearLogo) || undefined,
    clean_title: cleanTitle || item?.title,
    is_adult: isAdult,
    terms_by_type: {
      ...item?.terms_by_type,
      genre: mergedGenres,
    },
  };
}

async function enrichSpotlightItems(items: any[]): Promise<any[]> {
  if (!Array.isArray(items) || items.length === 0) return [];
  const reMap = await getReAnimeArtworkMap().catch(() => new Map<string, ArtworkHint>());
  return Promise.all(items.map((item) => resolveBestAnimeArtwork(item, reMap)));
}

async function fetchEpisodesFromAnikototv(id: string | number) {
  const res = await fetchBuffer(
    `${ANIKOTOTV_BASE}/ajax/episode/list/${id}`,
    {
      Referer: `${ANIKOTOTV_BASE}/`,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json',
    },
    7000
  );
  if (res.status !== 200) {
    return { episodes: [], malId: undefined };
  }
  const json = JSON.parse(res.data.toString('utf-8'));
  const html: string = json?.result || '';
  if (!html) {
    return { episodes: [], malId: undefined };
  }

  const anchors = [...html.matchAll(/<a\s+([^>]*data-id="[^"]+"[^>]*)>([\s\S]*?)<\/a>/gi)];
  let malId: string | undefined;
  const episodes: any[] = [];

  for (const m of anchors) {
    const attrs = m[1];
    const inner = m[2];
    const epId = attrs.match(/data-id="([^"]+)"/i)?.[1];
    const epNumStr = attrs.match(/data-num="([^"]+)"/i)?.[1];
    const epMal = attrs.match(/data-mal="([^"]*)"/i)?.[1];
    const hasSub = attrs.match(/data-sub="(\d+)"/i)?.[1] === '1';
    const hasDub = attrs.match(/data-dub="(\d+)"/i)?.[1] === '1';
    const isFiller = /\bfiller\b/i.test(attrs);
    const dataIds = attrs.match(/data-ids="([^"]+)"/i)?.[1];
    const titleSpan = inner.match(/<span class="d-title"[^>]*>([\s\S]*?)<\/span>/i);
    const jpAttr = inner.match(/data-jp="([^"]*)"/i)?.[1];

    if (!epNumStr || !dataIds) continue;
    const epNum = Number(epNumStr);
    if (Number.isNaN(epNum)) continue;

    if (!malId && epMal && epMal !== '0') {
      malId = epMal;
    }

    const embedUrlObj: { sub?: string; dub?: string } = {};
    if (hasSub) embedUrlObj.sub = `anikoto-srv://${dataIds}|sub`;
    if (hasDub) embedUrlObj.dub = `anikoto-srv://${dataIds}|dub`;
    if (!embedUrlObj.sub && !embedUrlObj.dub) {
      embedUrlObj.sub = `anikoto-srv://${dataIds}|sub`;
    }

    const cleanTitle = titleSpan ? stripHtmlTags(titleSpan[1]) : `Episode ${epNum}`;
    episodes.push({
      id: epId ? Number(epId) : epNum,
      title: cleanTitle || `Episode ${epNum}`,
      jp_title: jpAttr ? decodeHtmlEntities(jpAttr.trim()) : undefined,
      number: epNum,
      is_filler: isFiller,
      episode_embed_id: dataIds,
      embed_url: embedUrlObj,
    });
  }

  return { episodes, malId };
}

async function fetchFillerNumbersFromAnikototv(id: string | number): Promise<Set<number>> {
  const fillerSet = new Set<number>();
  try {
    const res = await fetchBuffer(
      `${ANIKOTOTV_BASE}/ajax/episode/list/${id}`,
      {
        Referer: `${ANIKOTOTV_BASE}/`,
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json',
      },
      4500
    );
    if (res.status !== 200) return fillerSet;
    const json = JSON.parse(res.data.toString('utf-8'));
    const html: string = json?.result || '';
    if (!html) return fillerSet;

    const anchors = html.matchAll(/<a\s+([^>]*data-id="[^"]+"[^>]*)>/gi);
    for (const m of anchors) {
      const attrs = m[1];
      if (!/\bfiller\b/i.test(attrs)) continue;
      const epNumStr = attrs.match(/data-num="([^"]+)"/i)?.[1];
      if (!epNumStr) continue;
      const epNum = Number(epNumStr);
      if (!Number.isNaN(epNum)) fillerSet.add(epNum);
    }
  } catch {
    // Non-fatal: filler highlight enrichment simply falls back to empty set
  }
  return fillerSet;
}

async function resolveAnikotoSrvToEmbedUrl(
  srvTokenUrl: string
): Promise<{ embedUrl: string; skipData?: { intro?: number[]; outro?: number[] } }> {
  const payload = srvTokenUrl.slice('anikoto-srv://'.length);
  const pipeIdx = payload.lastIndexOf('|');
  const dataIds = pipeIdx >= 0 ? payload.slice(0, pipeIdx) : payload;
  const audioType = pipeIdx >= 0 ? payload.slice(pipeIdx + 1) : 'sub';

  const listRes = await fetchBuffer(
    `${ANIKOTOTV_BASE}/ajax/server/list?servers=${encodeURIComponent(dataIds)}`,
    {
      Referer: `${ANIKOTOTV_BASE}/`,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json',
    },
    7000
  );
  if (listRes.status !== 200) {
    throw new Error(`Server list returned HTTP ${listRes.status}`);
  }
  const listJson = JSON.parse(listRes.data.toString('utf-8'));
  const listHtml: string = listJson?.result || '';
  if (!listHtml) {
    throw new Error('Empty server list from upstream');
  }

  const typeBlockRegex = new RegExp(
    `<div class="type"[^>]*data-type="${audioType}"[^>]*>([\\s\\S]*?)<\\/div>`,
    'i'
  );
  const typeBlock = listHtml.match(typeBlockRegex)?.[1] || listHtml;
  const serverItems = [
    ...typeBlock.matchAll(/<li[^>]*data-link-id="([^"]+)"[^>]*>([\s\S]*?)<\/li>/gi),
  ].map((m) => ({
    linkId: m[1],
    name: stripHtmlTags(m[2]),
  }));

  if (serverItems.length === 0) {
    throw new Error(`No ${audioType.toUpperCase()} servers found for this episode`);
  }

  // Prioritize MegaPlay-backed HD-1 / HD-2 servers first
  const ordered = [
    ...serverItems.filter((s) => /^hd-?1$/i.test(s.name)),
    ...serverItems.filter((s) => /^hd-?2$/i.test(s.name)),
    ...serverItems.filter((s) => !/^hd-?[12]$/i.test(s.name)),
  ];

  let fallbackUrl: string | null = null;
  let fallbackSkip: any;

  for (const srv of ordered) {
    try {
      const getRes = await fetchBuffer(
        `${ANIKOTOTV_BASE}/ajax/server?get=${encodeURIComponent(srv.linkId)}`,
        {
          Referer: `${ANIKOTOTV_BASE}/`,
          'X-Requested-With': 'XMLHttpRequest',
          Accept: 'application/json',
        },
        7000
      );
      if (getRes.status !== 200) continue;
      const getJson = JSON.parse(getRes.data.toString('utf-8'));
      const url = getJson?.result?.url;
      if (!url) continue;
      if (url.includes('megaplay.buzz')) {
        return { embedUrl: url, skipData: getJson?.result?.skip_data };
      }
      if (!fallbackUrl) {
        fallbackUrl = url;
        fallbackSkip = getJson?.result?.skip_data;
      }
    } catch {
      // Try next server
    }
  }

  if (fallbackUrl) {
    return { embedUrl: fallbackUrl, skipData: fallbackSkip };
  }
  throw new Error('Unable to obtain a playable embed URL from any upstream server');
}

// -------------------------------------------------------------
// 1. API: AniKoto Recent Anime (/api/anikoto/recent-anime)
// -------------------------------------------------------------
app.get('/api/anikoto/recent-anime', async (req: Request, res: Response) => {
  const page = Math.max(1, parseInt((req.query.page as string) || '1', 10) || 1);
  const perPage = Math.min(30, Math.max(1, parseInt((req.query.per_page as string) || '24', 10) || 24));
  const cacheKey = `${page}|${perPage}`;

  const cached = recentAnimeCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < 3 * 60 * 1000) {
    return res.json(cached.data);
  }

  // Try official API quickly first unless circuit-broken
  const upstreamData = await tryUpstreamAniKotoApi(req.originalUrl.replace(/^\/api\/anikoto/, ''));
  if (upstreamData) {
    if (Array.isArray(upstreamData.data)) {
      upstreamData.data = upstreamData.data.map((item: any) => {
        const flagged = {
          ...item,
          is_adult:
            Boolean(item?.is_adult) ||
            detectAdultOrEcchi({
              genres: item?.terms_by_type?.genre,
              rating: item?.rating,
              isAdult: item?.is_adult,
            }),
        };
        if (flagged?.id) seriesMetaCache.set(Number(flagged.id), flagged);
        return flagged;
      });
    }
    recentAnimeCache.set(cacheKey, { data: upstreamData, timestamp: Date.now() });
    return res.json(upstreamData);
  }

  try {
    const [filterRes, homeRes] = await Promise.all([
      fetchBuffer(`${ANIKOTOTV_BASE}/filter?sort=latest-updated&page=${page}`, {
        Referer: `${ANIKOTOTV_BASE}/`,
      }, 8000),
      page === 1
        ? fetchBuffer(`${ANIKOTOTV_BASE}/home`, { Referer: `${ANIKOTOTV_BASE}/` }, 6000).catch(() => null)
        : Promise.resolve(null),
    ]);

    if (filterRes.status !== 200) {
      return res.status(502).json({
        ok: false,
        error: `Anime catalog upstream returned HTTP ${filterRes.status}`,
      });
    }

    const parsed = parseFilterHtml(filterRes.data.toString('utf-8'));
    let items = deduplicateAnime(parsed.data).slice(0, perPage);

    const spotlightMap = homeRes && homeRes.status === 200
      ? parseHomeSpotlight(homeRes.data.toString('utf-8'))
      : new Map();

    // Enrich cards with spotlight background/descriptions or tooltip synopsis for top hero item
    items = items.map((item) => {
      const slugBase = (item.slug || '').replace(/-[a-z0-9]{4,6}$/i, '');
      const spot = spotlightMap.get(item.slug) || spotlightMap.get(slugBase);
      if (spot) {
        return {
          ...item,
          background_image: spot.background_image || item.background_image,
          description: item.description || spot.description,
          score: item.score === '8.0' && spot.score ? spot.score : item.score,
          year: item.year || spot.year,
        };
      }
      return item;
    });

    // Ensure the top spotlight items have real synopsis, year, status & genres from tooltip
    if (page === 1 && items.length > 0) {
      const spotlightCount = Math.min(4, items.length);
      await Promise.all(
        items.slice(0, spotlightCount).map(async (item, idx) => {
          if (item.description) return;
          try {
            const heroMeta = await fetchTooltipMeta(item.id);
            if (heroMeta) {
              items[idx] = {
                ...item,
                description: heroMeta.description || item.description,
                year: heroMeta.year || item.year,
                status: heroMeta.status || item.status,
                rating: heroMeta.rating || item.rating,
                score: heroMeta.score || item.score,
                terms_by_type: {
                  ...item.terms_by_type,
                  genre: heroMeta.genres.length > 0 ? heroMeta.genres : item.terms_by_type?.genre || [],
                },
              };
            }
          } catch {
            // Non-fatal
          }
        })
      );
    }

    for (const item of items) {
      if (item?.id) {
        const existing = seriesMetaCache.get(item.id) || {};
        seriesMetaCache.set(item.id, { ...existing, ...item });
      }
    }

    const payload = {
      ok: true,
      anikoto_domains: [ANIKOTOTV_BASE],
      data: items,
      pagination: {
        page,
        per_page: perPage,
        total: items.length * Math.max(1, parsed.totalPages),
        total_pages: Math.max(1, parsed.totalPages),
      },
    };

    recentAnimeCache.set(cacheKey, { data: payload, timestamp: Date.now() });
    return res.json(payload);
  } catch (err: any) {
    console.error('Recent anime fallback error:', err.message);
    return res.status(502).json({
      ok: false,
      error: err.message || 'Unable to load recent anime catalog',
    });
  }
});

const episodeMetaCache = new Map<string, { data: Record<number, { title?: string; description?: string; thumbnail?: string; airDate?: string }>; timestamp: number }>();

async function resolveEpisodeMetadataMap(params: {
  aniId?: string;
  malId?: string;
  title?: string;
}): Promise<Record<number, { title?: string; description?: string; thumbnail?: string; airDate?: string }>> {
  let aniId = params.aniId ? String(params.aniId).trim() : '';
  let malId = params.malId ? String(params.malId).trim() : '';

  if (!aniId && !malId && params.title) {
    try {
      const hint = await fetchAniListArtworkHint({ title: params.title });
      if (hint.aniId) aniId = String(hint.aniId);
      if (hint.malId) malId = String(hint.malId);
    } catch {
      // Non-fatal
    }
  }

  const cacheKey = aniId ? `ani:${aniId}` : malId ? `mal:${malId}` : '';
  if (!cacheKey) return {};

  const cached = episodeMetaCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < 6 * 60 * 60 * 1000) {
    return cached.data;
  }

  const map: Record<number, { title?: string; description?: string; thumbnail?: string; airDate?: string }> = {};
  try {
    const query = aniId ? `anilist_id=${encodeURIComponent(aniId)}` : `mal_id=${encodeURIComponent(malId)}`;
    const res = await fetchBuffer(
      `https://api.ani.zip/mappings?${query}`,
      { Accept: 'application/json', Referer: 'https://api.ani.zip/' },
      4500
    );
    if (res.status === 200) {
      const json = JSON.parse(res.data.toString('utf-8'));
      const eps = json?.episodes;
      if (eps && typeof eps === 'object') {
        for (const [k, raw] of Object.entries<any>(eps)) {
          const epNum = Number(raw?.episodeNumber ?? raw?.episode ?? k);
          if (!Number.isFinite(epNum) || epNum <= 0) continue;
          const titleObj = raw?.title;
          const epTitle =
            typeof titleObj === 'string'
              ? titleObj
              : titleObj?.en || titleObj?.['x-jat'] || titleObj?.ja || undefined;
          const rawDesc = raw?.overview || raw?.summary || '';
          const cleanDesc = rawDesc
            ? String(rawDesc).replace(/\n?Source:\s*.*$/i, '').trim()
            : undefined;
          map[epNum] = {
            title: epTitle ? String(epTitle).trim() : undefined,
            description: cleanDesc || undefined,
            thumbnail: raw?.image ? String(raw.image).trim() : undefined,
            airDate: raw?.airDate || raw?.airdate || undefined,
          };
        }
      }
    }
  } catch {
    // Non-fatal
  }

  episodeMetaCache.set(cacheKey, { data: map, timestamp: Date.now() });
  return map;
}

// -------------------------------------------------------------
// 1a-meta. API: Episode Thumbnails & Descriptions (/api/anime/episode-meta)
// -------------------------------------------------------------
app.get('/api/anime/episode-meta', async (req: Request, res: Response) => {
  const aniId = req.query.aniId ? String(req.query.aniId).trim() : undefined;
  const malId = req.query.malId ? String(req.query.malId).trim() : undefined;
  const title = req.query.title ? String(req.query.title).trim() : undefined;

  if (!aniId && !malId && !title) {
    return res.json({ ok: true, episodes: {} });
  }

  const episodes = await resolveEpisodeMetadataMap({ aniId, malId, title });
  return res.json({ ok: true, episodes });
});

// -------------------------------------------------------------
// 1a. API: AniKoto Series Detail (/api/anikoto/series/:id)
// -------------------------------------------------------------
app.get('/api/anikoto/series/:id', async (req: Request, res: Response) => {
  const idStr = String(req.params.id || '').trim();
  if (!idStr || !/^\d+$/.test(idStr)) {
    return res.status(400).json({ ok: false, error: 'Valid numeric anime series ID is required' });
  }
  const idNum = parseInt(idStr, 10);

  const cached = seriesDetailCache.get(idStr);
  if (cached && Date.now() - cached.timestamp < 3 * 60 * 1000) {
    return res.json(cached.data);
  }

  const [upstreamData, fillerNumbers] = await Promise.all([
    tryUpstreamAniKotoApi(`/series/${idStr}`),
    fetchFillerNumbersFromAnikototv(idStr),
  ]);
  if (upstreamData?.data?.anime) {
    upstreamData.data.anime.is_adult =
      Boolean(upstreamData.data.anime.is_adult) ||
      detectAdultOrEcchi({
        genres: upstreamData.data.anime.terms_by_type?.genre,
        rating: upstreamData.data.anime.rating,
        isAdult: upstreamData.data.anime.is_adult,
      });
    if (Array.isArray(upstreamData.data.episodes)) {
      upstreamData.data.episodes = upstreamData.data.episodes.map((ep: any) => ({
        ...ep,
        is_filler: Boolean(ep?.is_filler) || fillerNumbers.has(Number(ep?.number)),
      }));
    }
    seriesDetailCache.set(idStr, { data: upstreamData, timestamp: Date.now() });
    return res.json(upstreamData);
  }

  try {
    const [tooltipMeta, epData] = await Promise.all([
      fetchTooltipMeta(idStr).catch(() => null),
      fetchEpisodesFromAnikototv(idStr),
    ]);

    const cachedMeta = seriesMetaCache.get(idNum);
    const watchUrl =
      tooltipMeta?.watchUrl ||
      (cachedMeta?.slug ? `${ANIKOTOTV_BASE}/watch/${cachedMeta.slug}` : undefined);

    let watchMeta: any = null;
    if (watchUrl && (!cachedMeta?.poster || !tooltipMeta?.description)) {
      watchMeta = await fetchWatchPageMeta(watchUrl).catch(() => null);
    }

    const title = watchMeta?.title || tooltipMeta?.title || cachedMeta?.title || '';
    if (!title && epData.episodes.length === 0) {
      return res.status(404).json({
        ok: false,
        error: 'Anime series not found in catalog',
      });
    }

    const subCount = epData.episodes.filter((e) => e.embed_url?.sub).length;
    const dubCount = epData.episodes.filter((e) => e.embed_url?.dub).length;

    const genres =
      watchMeta?.genres?.length > 0
        ? watchMeta.genres
        : tooltipMeta?.genres?.length
        ? tooltipMeta.genres
        : cachedMeta?.terms_by_type?.genre || [];

    const resolvedRating = watchMeta?.rating || tooltipMeta?.rating || cachedMeta?.rating;
    const isAdultFlag =
      Boolean(cachedMeta?.is_adult) ||
      Boolean(tooltipMeta?.is_adult) ||
      Boolean(watchMeta?.is_adult) ||
      detectAdultOrEcchi({
        genres,
        rating: resolvedRating,
      });

    const anime = {
      id: idNum,
      title: title || `Anime #${idNum}`,
      alternative: watchMeta?.alternative || tooltipMeta?.alternative || cachedMeta?.alternative || '',
      titles: watchMeta?.titles || tooltipMeta?.titles || cachedMeta?.titles || '',
      slug: tooltipMeta?.slug || cachedMeta?.slug || '',
      poster: watchMeta?.poster || cachedMeta?.poster || '',
      background_image: cachedMeta?.background_image || undefined,
      clear_logo: cachedMeta?.clear_logo || undefined,
      clean_title: cachedMeta?.clean_title || undefined,
      description: watchMeta?.description || tooltipMeta?.description || cachedMeta?.description || '',
      rating: resolvedRating,
      is_adult: isAdultFlag,
      score: watchMeta?.score || tooltipMeta?.score || cachedMeta?.score || '8.0',
      year: watchMeta?.year || tooltipMeta?.year || cachedMeta?.year,
      aired: watchMeta?.aired || cachedMeta?.aired,
      duration: watchMeta?.duration || tooltipMeta?.duration || cachedMeta?.duration,
      status: watchMeta?.status || tooltipMeta?.status || cachedMeta?.status || 'Unknown',
      episodes:
        watchMeta?.episodes ||
        cachedMeta?.episodes ||
        (epData.episodes.length > 0 ? String(epData.episodes.length) : '1'),
      ani_id: cachedMeta?.ani_id,
      mal_id: epData.malId || cachedMeta?.mal_id,
      is_sub: subCount > 0 ? 1 : cachedMeta?.is_sub || 0,
      is_dub: dubCount > 0 ? 1 : cachedMeta?.is_dub || 0,
      terms_by_type: {
        genre: genres,
        type: [watchMeta?.type || cachedMeta?.terms_by_type?.type?.[0] || 'TV'],
      },
    };

    seriesMetaCache.set(idNum, { ...(cachedMeta || {}), ...anime });

    const payload = {
      ok: true,
      anikoto_domains: [ANIKOTOTV_BASE],
      data: {
        anime,
        episodes: epData.episodes,
      },
    };

    seriesDetailCache.set(idStr, { data: payload, timestamp: Date.now() });
    return res.json(payload);
  } catch (err: any) {
    console.error('Series detail fallback error:', err.message);
    return res.status(502).json({
      ok: false,
      error: err.message || 'Failed to load anime series details',
    });
  }
});

// -------------------------------------------------------------
// 1b-proxy. API: Proxy remaining AniKoto API paths (/api/anikoto/*)
// -------------------------------------------------------------
app.use('/api/anikoto', async (req: Request, res: Response) => {
  const targetPath = req.originalUrl.replace(/^\/api\/anikoto/, '');
  const targetUrl = `${ANIKOTO_API_BASE}${targetPath}`;
  try {
    const upstream = await fetchBuffer(
      targetUrl,
      {
        Accept: 'application/json',
        Referer: ANIKOTO_API_BASE,
      },
      6000
    );
    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers['content-type'] || 'application/json');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.send(upstream.data);
  } catch (err: any) {
    res.status(502).json({ ok: false, error: err.message || 'AniKoto upstream proxy error' });
  }
});

// -------------------------------------------------------------
// 1b. API: AniKoto Catalog & Search Proxy (/api/anime/catalog)
// -------------------------------------------------------------
const catalogCache = new Map<string, { data: any; timestamp: number }>();
const CATALOG_CACHE_TTL = 3 * 60 * 1000; // 3 minutes

const ANIKOTO_GENRE_MAP: Record<string, string> = {
  action: '1',
  'action & adventure': '2344',
  adventure: '2',
  animation: '2345',
  'award winning': '2357',
  'boys love': '2330',
  cars: '538',
  comedy: '8',
  dementia: '453',
  demons: '119',
  drama: '62',
  ecchi: '214',
  erotica: '2322',
  fantasy: '3',
  game: '180',
  'girls love': '2328',
  gourmet: '2326',
  harem: '215',
  hentai: '2374',
  historical: '70',
  horror: '222',
  isekai: '74',
  josei: '404',
  kids: '46',
  magic: '203',
  'mahou shoujo': '2310',
  'martial arts': '114',
  mecha: '123',
  military: '125',
  music: '242',
  mystery: '57',
  parody: '162',
  police: '136',
  psychological: '73',
  romance: '28',
  samurai: '163',
  school: '14',
  'sci-fi': '12',
  'sci-fi & fantasy': '2352',
  seinen: '50',
  shoujo: '252',
  'shoujo ai': '235',
  shounen: '15',
  'shounen ai': '233',
  'slice of life': '35',
  space: '124',
  sports: '29',
  'super power': '16',
  supernatural: '9',
  suspense: '2316',
  thriller: '54',
  vampire: '58',
};

const COMMON_ANIME_KEYWORDS = [
  'silent', 'voice', 'evangelion', 'cowboy', 'bebop', 'demon', 'slayer',
  'dragon', 'ball', 'naruto', 'shippuden', 'one', 'piece', 'bleach',
  'hunter', 'clover', 'black', 'jujutsu', 'kaisen', 'hero', 'academia',
  'alchemist', 'fullmetal', 'brotherhood', 'steins', 'gate', 'death', 'note',
  'punch', 'man', 'tokyo', 'ghoul', 'revengers', 'attack', 'titan',
  'frieren', 'apothecary', 'diaries', 'leveling', 'solo', 'dorohedoro',
  'ranma', 'inuyasha', 'mononoke', 'princess', 'chihiro', 'sailor', 'moon',
  'berserk', 'geass', 'code', 'gundam', 'fate', 'stay', 'night', 'sword',
  'art', 'online', 'vinland', 'saga', 'mob', 'psycho', 'haikyuu', 'dr',
  'stone', 'chainsaw', 're', 'zero', 'overlord', 'classroom', 'elite',
  'konosuba', 'bungo', 'stray', 'dogs', 'blue', 'lock', 'hell', 'paradise',
  'spy', 'family', 'bocchi', 'rock', 'mashle', 'kaiju', 'wind', 'breaker',
  'dungeon', 'delicious', 'horimiya', 'kaguya', 'sama', 'love', 'war',
  'violet', 'evergarden', 'your', 'name', 'weathering', 'suzume', 'initial',
  'trigun', 'lain', 'slayers', 'suikoden', 'yu', 'hakusho', 'gintama'
];

function decodeHtmlEntities(str: string): string {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—')
    .replace(/&#x2F;/gi, '/');
}

function findTypoCorrection(query: string): string | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  let changed = false;
  const correctedWords = words.map((w) => {
    if (w.length < 4) return w;
    if (COMMON_ANIME_KEYWORDS.includes(w)) return w;
    let best = w;
    let minD = Infinity;
    for (const kw of COMMON_ANIME_KEYWORDS) {
      const an = w.length, bn = kw.length;
      if (Math.abs(an - bn) > 2) continue;
      const matrix: number[][] = Array.from({ length: bn + 1 }, (_, i) => [i]);
      for (let j = 0; j <= an; j++) matrix[0][j] = j;
      for (let i = 1; i <= bn; i++) {
        for (let j = 1; j <= an; j++) {
          if (kw[i - 1] === w[j - 1]) matrix[i][j] = matrix[i - 1][j - 1];
          else matrix[i][j] = Math.min(matrix[i - 1][j - 1] + 1, matrix[i - 1][j] + 1, matrix[i][j - 1] + 1);
        }
      }
      const d = matrix[bn][an];
      if (d < minD && (d <= 1 || (w.length >= 6 && d <= 2))) {
        minD = d;
        best = kw;
      }
    }
    if (best !== w) changed = true;
    return best;
  });
  return changed ? correctedWords.join(' ') : null;
}

function parseFilterHtml(html: string) {
  const rawCards = html.split(/<div class="item\s*">/).slice(1);
  const data = rawCards
    .map((c) => {
      const idMatch = c.match(/data-tip="(\d+)"/i);
      const titleMatch =
        c.match(/class="name d-title"[^>]*href="([^"]*)"[^>]*data-jp="([^"]*)"[^>]*>([^<]+)<\/a>/i) ||
        c.match(/class="name d-title"[^>]*href="([^"]*)"[^>]*>([^<]+)<\/a>/i);
      const imgMatch = c.match(/<img[^>]*src="([^"]+)"/i);
      const subMatch = c.match(/class="ep-status sub"[^>]*>[\s\S]*?<span>\s*(\d+)/i);
      const dubMatch = c.match(/class="ep-status dub"[^>]*>[\s\S]*?<span>\s*(\d+)/i);
      const totalEpMatch = c.match(/class="ep-status total"[^>]*>[\s\S]*?<span>\s*(\d+)/i);
      const typeMatch = c.match(/<div class="right">\s*([^<]+)\s*<\/div>/i);
      const scoreMatch = c.match(/class="m-item rated"[^>]*>[\s\S]*?<span>([\d.]+)/i);

      const genres = [
        ...c.matchAll(/<a href="https?:\/\/anikototv\.[^/]+\/genre\/[^"]*"[^>]*>\s*([^<]+)\s*<\/a>/gi),
      ].map((m) => decodeHtmlEntities(m[1].trim()));

      const href = titleMatch ? titleMatch[1] : '';
      const slugMatch = href.match(/\/watch\/([^/]+)/);
      const rawTitle = titleMatch ? (titleMatch[3] ? titleMatch[3].trim() : titleMatch[2].trim()) : '';
      const rawAlt = titleMatch && titleMatch[2] && titleMatch[3] ? titleMatch[2].trim() : '';

      const title = decodeHtmlEntities(rawTitle);
      const alternative = decodeHtmlEntities(rawAlt);

      // Extract year from title if present (e.g. "Cowboy Bebop (1998)")
      const yearInTitleMatch = title.match(/\((\d{4})\)/) || alternative.match(/\((\d{4})\)/);
      const year = yearInTitleMatch ? parseInt(yearInTitleMatch[1], 10) : undefined;

      const episodes = totalEpMatch
        ? totalEpMatch[1]
        : subMatch
        ? subMatch[1]
        : dubMatch
        ? dubMatch[1]
        : '1';

      const hasAdultBadge = /class="[^"]*\badult\b[^"]*"/i.test(c);

      return {
        id: idMatch ? parseInt(idMatch[1], 10) : 0,
        title,
        alternative,
        titles: alternative ? `${title}, ${alternative}` : title,
        poster: imgMatch ? imgMatch[1] : '',
        slug: slugMatch ? slugMatch[1] : '',
        description: '',
        status: 'Completed',
        year,
        score: scoreMatch ? scoreMatch[1] : '8.0',
        episodes,
        is_sub: subMatch ? 1 : 0,
        is_dub: dubMatch ? 1 : 0,
        is_adult: detectAdultOrEcchi({ genres, hasAdultHtml: hasAdultBadge }),
        terms_by_type: {
          genre: genres,
          type: typeMatch ? [decodeHtmlEntities(typeMatch[1].trim())] : ['Anime'],
        },
      };
    })
    .filter((item) => item.id > 0 && item.title);

  const pageMatches = [...html.matchAll(/class="page-link"[^>]*>(\d+)<\/a>/g)].map((m) =>
    parseInt(m[1], 10)
  );
  const totalPages = pageMatches.length > 0 ? Math.max(...pageMatches) : 1;

  return { data, totalPages, rawCount: rawCards.length };
}

function deduplicateAnime(items: any[]): any[] {
  const seenIds = new Set<number>();
  const seenTitles = new Set<string>();
  const result: any[] = [];

  for (const item of items) {
    if (!item.id || !item.title) continue;
    if (seenIds.has(item.id)) continue;
    const norm = item.title.toLowerCase().replace(/[^\w]/g, '');
    const key = `${norm}_${item.year || item.episodes || ''}`;
    if (seenTitles.has(key)) continue;

    seenIds.add(item.id);
    seenTitles.add(key);
    result.push(item);
  }
  return result;
}

function computeRelevanceScore(item: any, query: string): number {
  if (!query) return 100;
  const qNorm = query.toLowerCase().replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  const qTokens = qNorm.split(' ').filter(Boolean);

  const tNorm = (item.title || '').toLowerCase().replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  const altNorm = (item.alternative || '').toLowerCase().replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  const titlesNorm = (item.titles || '').toLowerCase().replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  const genresNorm = (item.terms_by_type?.genre || []).join(' ').toLowerCase();
  const typesNorm = (item.terms_by_type?.type || []).join(' ').toLowerCase();

  const titleWords = tNorm.split(' ').filter(Boolean);
  const altWords = altNorm.split(' ').filter(Boolean);

  // 1. Exact full title / alt match
  if (tNorm === qNorm) return 2000;
  if (altNorm === qNorm) return 1900;
  // 2. Main/Alt title starts with query
  if (tNorm.startsWith(qNorm)) return 1650;
  if (altNorm.startsWith(qNorm)) return 1550;
  // 3. Exact whole-word matches in title
  if (qTokens.length > 0 && qTokens.every((tok) => titleWords.includes(tok))) return 1450;
  // 4. Main title contains exact phrase
  if (tNorm.includes(qNorm)) return 1200;
  if (altNorm.includes(qNorm)) return 1100;
  // 5. All tokens present via word-prefix in title or alt
  if (qTokens.length > 0 && qTokens.every((tok) => titleWords.some((w: string) => w.startsWith(tok)))) return 950;
  if (qTokens.length > 1 && qTokens.every((tok) => tNorm.includes(tok))) return 850;
  if (qTokens.length > 1 && qTokens.every((tok) => titlesNorm.includes(tok))) return 750;
  // 6. Category / Genre / Type exact match
  if (qTokens.length > 0 && qTokens.every((tok) => genresNorm.includes(tok) || typesNorm.includes(tok))) return 680;
  // 7. Partial token matches across title, alt, or category
  const matchingTokens = qTokens.filter(
    (tok) => tNorm.includes(tok) || altNorm.includes(tok) || genresNorm.includes(tok) || typesNorm.includes(tok)
  );
  if (matchingTokens.length > 0) {
    return 400 + (matchingTokens.length / qTokens.length) * 180;
  }
  return 150;
}

function findMatchingGenreIdsFromQuery(query: string): Array<{ name: string; id: string }> {
  const tokens = query
    .toLowerCase()
    .replace(/[^\w\s&-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return [];

  const matches: Array<{ name: string; id: string; score: number }> = [];
  for (const [genreKey, genreId] of Object.entries(ANIKOTO_GENRE_MAP)) {
    let score = 0;
    const full = tokens.join(' ');
    if (genreKey === full) score = 100;
    else if (genreKey.startsWith(full)) score = 70;
    else if (tokens.some((tok) => genreKey === tok || genreKey.split(/[\s&-]+/).some((w) => w === tok))) score = 50;
    else if (tokens.some((tok) => tok.length >= 3 && genreKey.startsWith(tok))) score = 30;
    if (score > 0) {
      matches.push({ name: genreKey, id: genreId, score });
    }
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, 2);
}

function seededShuffle<T>(arr: T[], seedNum: number): T[] {
  const copy = [...arr];
  let s = seedNum >>> 0;
  for (let i = copy.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function expandYearRange(yearStr: string): string[] {
  const y = yearStr.trim().toLowerCase();
  if (y === '1990s') {
    return ['1999', '1998', '1997', '1996', '1995', '1994', '1993', '1992', '1991', '1990'];
  }
  if (y === '1980s') {
    return ['1989', '1988', '1987', '1986', '1985', '1984', '1983', '1982', '1981', '1980'];
  }
  if (y === '2000s') {
    return ['2009', '2008', '2007', '2006', '2005', '2004', '2003', '2002', '2001', '2000'];
  }
  if (y === '2010s') {
    return ['2019', '2018', '2017', '2016', '2015', '2014', '2013', '2012', '2011', '2010'];
  }
  if (y === 'classic' || y === 'pre-1980') {
    return ['1979', '1978', '1977', '1976', '1975', '1974', '1973', '1972', '1971', '1970'];
  }
  if (/^\d{4}$/.test(y)) {
    return [y];
  }
  return [];
}

app.get('/api/anime/catalog', async (req: Request, res: Response) => {
  const rawKeyword = ((req.query.keyword || req.query.query || '') as string).trim();
  const rawGenre = ((req.query.genre || '') as string).trim();
  const rawType = ((req.query.type || '') as string).trim();
  const rawYear = ((req.query.year || '') as string).trim();
  const rawStatus = ((req.query.status || '') as string).trim();
  const rawSeason = ((req.query.season || '') as string).trim();
  const rawAudio = ((req.query.audio || req.query.language || '') as string).trim();
  const rawSort = ((req.query.sort || 'default') as string).trim();
  const page = parseInt((req.query.page as string) || '1', 10);

  const normQ = rawKeyword.toLowerCase().replace(/\s+/g, ' ').trim();
  const isGenreAll = !rawGenre || rawGenre.toLowerCase() === 'all';
  const isTypeAll = !rawType || rawType.toLowerCase() === 'all';
  const isYearAll = !rawYear || rawYear.toLowerCase() === 'all';
  const isStatusAll = !rawStatus || rawStatus.toLowerCase() === 'all';
  const isSeasonAll = !rawSeason || rawSeason.toLowerCase() === 'all';
  const isAudioAll = !rawAudio || rawAudio.toLowerCase() === 'all';

  const cacheKey = `${normQ}|${rawGenre}|${rawType}|${rawYear}|${rawStatus}|${rawSeason}|${rawAudio}|${rawSort}|${page}`;
  const cached = catalogCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CATALOG_CACHE_TTL) {
    return res.json(cached.data);
  }

  try {
    const searchParams = new URLSearchParams();
    if (normQ) {
      searchParams.append('keyword', normQ);
    }

    // Genre filter
    if (!isGenreAll) {
      const genreTokens = rawGenre.split(',').map((g) => g.trim().toLowerCase());
      for (const g of genreTokens) {
        const gid = ANIKOTO_GENRE_MAP[g];
        if (gid) searchParams.append('genre[]', gid);
      }
    }

    // Anime Type filter
    if (!isTypeAll) {
      searchParams.append('term_type[]', rawType);
    }

    // Year filter (including decades expansion)
    if (!isYearAll) {
      const expandedYears = expandYearRange(rawYear);
      for (const y of expandedYears) {
        searchParams.append('year[]', y);
      }
    }

    // Status filter
    if (!isStatusAll) {
      searchParams.append('status[]', rawStatus);
    }

    // Season filter
    if (!isSeasonAll) {
      searchParams.append('season[]', rawSeason.toLowerCase());
    }

    // Audio / Language filter
    if (!isAudioAll) {
      searchParams.append('language[]', rawAudio.toLowerCase());
    }

    // Sort mapping (omit sort when 'default' because anikototv.bz returns HTTP 500 on many keyword searches with sort=default)
    let upstreamSort = 'default';
    if (rawSort === 'score' || rawSort === 'rating' || rawSort === 'highest-rated') {
      upstreamSort = 'score';
    } else if (rawSort === 'latest-updated' || rawSort === 'newest') {
      upstreamSort = 'latest-updated';
    } else if (rawSort === 'latest-added') {
      upstreamSort = 'latest-added';
    } else if (rawSort === 'release-date' || rawSort === 'oldest') {
      upstreamSort = 'release-date';
    } else if (rawSort === 'name-az' || rawSort === 'title') {
      upstreamSort = 'name-az';
    } else if (rawSort === 'most-viewed' || rawSort === 'popular') {
      upstreamSort = 'most-viewed';
    } else if (rawSort === 'number_of_episodes' || rawSort === 'episodes') {
      upstreamSort = 'number_of_episodes';
    }
    if (upstreamSort !== 'default') {
      searchParams.append('sort', upstreamSort);
    }
    searchParams.append('page', String(page));

    const targetUrl = `${ANIKOTOTV_BASE}/filter?${searchParams.toString()}`;

    // If keyword matches a genre/category and user didn't filter by genre yet, fetch category items in parallel
    const categoryMatches = normQ && isGenreAll ? findMatchingGenreIdsFromQuery(normQ) : [];
    const primaryPromise = fetchBuffer(targetUrl, {
      Referer: `${ANIKOTOTV_BASE}/`,
    });

    const categoryPromise =
      categoryMatches.length > 0 && page === 1
        ? (() => {
            const catParams = new URLSearchParams(searchParams);
            catParams.delete('keyword');
            catParams.append('genre[]', categoryMatches[0].id);
            return fetchBuffer(`${ANIKOTOTV_BASE}/filter?${catParams.toString()}`, {
              Referer: `${ANIKOTOTV_BASE}/`,
            }).catch(() => null);
          })()
        : Promise.resolve(null);

    let [upstream, catUpstream] = await Promise.all([primaryPromise, categoryPromise]);

    // Safeguard: if upstream returned 5xx when a sort parameter was sent, retry once without sort
    if (upstream.status >= 500 && searchParams.has('sort')) {
      const retryParams = new URLSearchParams(searchParams);
      retryParams.delete('sort');
      const retryRes = await fetchBuffer(`${ANIKOTOTV_BASE}/filter?${retryParams.toString()}`, {
        Referer: `${ANIKOTOTV_BASE}/`,
      }).catch(() => null);
      if (retryRes && retryRes.status === 200) {
        upstream = retryRes;
      }
    }

    if (upstream.status !== 200) {
      return res.status(upstream.status).json({
        ok: false,
        error: `Catalog service returned HTTP ${upstream.status}`,
      });
    }

    const html = upstream.data.toString('utf-8');
    let parsed = parseFilterHtml(html);
    let items = parsed.data;
    let didYouMean: string | undefined;

    if (catUpstream && catUpstream.status === 200) {
      const catParsed = parseFilterHtml(catUpstream.data.toString('utf-8'));
      if (catParsed.data.length > 0) {
        items = [...items, ...catParsed.data];
      }
    }

    // Typo recovery: if search query was provided and returned 0 items
    if (normQ && items.length === 0) {
      const correction = findTypoCorrection(normQ);
      if (correction && correction !== normQ) {
        const typoParams = new URLSearchParams(searchParams);
        typoParams.set('keyword', correction);
        try {
          const typoUpstream = await fetchBuffer(`${ANIKOTOTV_BASE}/filter?${typoParams.toString()}`, {
            Referer: `${ANIKOTOTV_BASE}/`,
          });
          if (typoUpstream.status === 200) {
            const typoParsed = parseFilterHtml(typoUpstream.data.toString('utf-8'));
            if (typoParsed.data.length > 0) {
              items = typoParsed.data;
              parsed = typoParsed;
              didYouMean = correction;
            }
          }
        } catch {
          // Keep primary
        }
      }
    }

    // Also include local cached series matches for instant coverage
    if (normQ && seriesMetaCache.size > 0) {
      const cachedMatches: any[] = [];
      for (const cachedItem of seriesMetaCache.values()) {
        if (computeRelevanceScore(cachedItem, didYouMean || normQ) >= 650) {
          cachedMatches.push(cachedItem);
        }
      }
      if (cachedMatches.length > 0) {
        items = [...items, ...cachedMatches];
      }
    }

    // Deduplicate items
    items = deduplicateAnime(items);

    // Apply client/server precision filter when keyword is present (including category/genre matching)
    if (normQ) {
      const activeQuery = didYouMean || normQ;
      const tokens = activeQuery.split(' ').filter(Boolean);
      items = items.filter((item) => {
        const t = (item.title || '').toLowerCase().replace(/[^\w\s-]/g, ' ');
        const alt = (item.alternative || '').toLowerCase().replace(/[^\w\s-]/g, ' ');
        const genres = (item.terms_by_type?.genre || []).join(' ').toLowerCase();
        const types = (item.terms_by_type?.type || []).join(' ').toLowerCase();
        const combined = `${t} ${alt} ${genres} ${types}`;
        return (
          combined.includes(activeQuery) ||
          tokens.every((tok) => combined.includes(tok)) ||
          computeRelevanceScore(item, activeQuery) >= 400
        );
      });

      // Sort by relevance score when default/relevance is requested
      if (upstreamSort === 'default') {
        items.sort((a, b) => computeRelevanceScore(b, activeQuery) - computeRelevanceScore(a, activeQuery));
      }
    }

    // Filter by genre verification (supports single or comma-separated multi-genre AND selection)
    if (!isGenreAll) {
      const genreTokens = rawGenre
        .split(',')
        .map((g) => g.trim().toLowerCase())
        .filter((g) => g && g !== 'all');
      if (genreTokens.length > 0) {
        items = items.filter((item) => {
          const itemGenres = item.terms_by_type?.genre || [];
          return genreTokens.every((targetG) =>
            itemGenres.some((g: string) => g.toLowerCase() === targetG)
          );
        });
      }
    }

    // Filter by type verification
    if (!isTypeAll) {
      const targetT = rawType.toLowerCase();
      items = items.filter((item) => {
        const itemTypes = item.terms_by_type?.type || [];
        return itemTypes.some((t: string) => t.toLowerCase() === targetT);
      });
    }

    // Total pages: use upstream pagination if available, otherwise bounded by items
    const effectiveTotalPages = parsed.totalPages > 1 ? parsed.totalPages : Math.ceil(items.length / 30) || 1;

    const payload = {
      ok: true,
      data: items,
      pagination: {
        page,
        per_page: 30,
        total: items.length,
        total_pages: effectiveTotalPages,
      },
      diagnostics: {
        requestUrl: `/api/anime/catalog?${searchParams.toString()}`,
        status: upstream.status,
        loadedCount: parsed.data.length,
        matchCount: items.length,
        query: rawKeyword,
        genre: rawGenre || 'All',
        type: rawType || 'All',
        year: rawYear || 'All',
        statusFilter: rawStatus || 'All',
        season: rawSeason || 'All',
        audio: rawAudio || 'All',
        sort: rawSort,
        didYouMean,
        sampleTitleFields: items.slice(0, 3).map((i: any) => ({
          id: i.id,
          title: i.title,
          alternative: i.alternative,
          titles: i.titles,
          genres: i.terms_by_type?.genre,
        })),
      },
    };

    for (const item of items) {
      if (item?.id) {
        const existing = seriesMetaCache.get(item.id) || {};
        seriesMetaCache.set(item.id, { ...existing, ...item });
      }
    }

    catalogCache.set(cacheKey, { data: payload, timestamp: Date.now() });
    return res.json(payload);
  } catch (err: any) {
    console.error('Catalog search error:', err.message);
    return res.status(502).json({
      ok: false,
      error: err.message || 'Failed to search anime catalog',
      diagnostics: {
        query: rawKeyword,
        genre: rawGenre,
        error: err.message,
      },
    });
  }
});

// -------------------------------------------------------------
// 1B. API: Daily 24h Randomized Home Category Sections (/api/anime/home-categories)
// -------------------------------------------------------------
const homeCategoriesCache = new Map<string, { dayKey: number; data: any }>();

const HOME_CORE_CATEGORIES = [
  { key: 'action', label: 'Action & Battle', subtitle: 'High-octane fights & adventures' },
  { key: 'romance', label: 'Romance & Love', subtitle: 'Heartfelt stories & relationships' },
  { key: 'horror', label: 'Horror & Dark', subtitle: 'Chilling mysteries & supernatural thrills' },
];

const HOME_ROTATING_CATEGORIES = [
  { key: 'isekai', label: 'Isekai Worlds', subtitle: 'Transported to another realm' },
  { key: 'fantasy', label: 'Fantasy & Magic', subtitle: 'Mythical quests & enchanted worlds' },
  { key: 'comedy', label: 'Comedy Hits', subtitle: 'Laugh-out-loud fan favorites' },
  { key: 'sci-fi', label: 'Sci-Fi & Future', subtitle: 'Cyberpunk, space & mecha horizons' },
  { key: 'slice of life', label: 'Slice of Life', subtitle: 'Cozy everyday moments' },
  { key: 'mystery', label: 'Mystery & Detective', subtitle: 'Twists, clues & investigations' },
  { key: 'sports', label: 'Sports & Rivals', subtitle: 'Championship spirit & teamwork' },
  { key: 'supernatural', label: 'Supernatural', subtitle: 'Spirits, curses & hidden powers' },
  { key: 'psychological', label: 'Psychological & Thriller', subtitle: 'Mind games & suspense' },
  { key: 'historical', label: 'Historical & Samurai', subtitle: 'Legends of past eras' },
  { key: 'adventure', label: 'Grand Adventure', subtitle: 'Epic journeys & uncharted realms' },
  { key: 'drama', label: 'Emotional Drama', subtitle: 'Deep character stories & turning points' },
  { key: 'demons', label: 'Demons & Dark Fantasy', subtitle: 'Cursed blades, contracts & battles' },
  { key: 'magic', label: 'Magic & Sorcery', subtitle: 'Spellcasters, guilds & arcane academies' },
  { key: 'school', label: 'School & Youth', subtitle: 'Campus rivalries & unforgettable days' },
  { key: 'thriller', label: 'High-Stakes Thriller', subtitle: 'Edge-of-your-seat tension & twists' },
  { key: 'vampire', label: 'Vampires & Nocturne', subtitle: 'Immortal bloodlines & midnight lore' },
  { key: 'super power', label: 'Super Powers', subtitle: 'Extraordinary abilities & clashes' },
];

function getGenreDisplayName(genreKey: string): string {
  return genreKey
    .split(' ')
    .map((w) => (w === '&' ? '&' : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

// -------------------------------------------------------------
// 1A-spot. API: Curated Hero Spotlight with Logos & Clean Titles (/api/anime/spotlight)
// -------------------------------------------------------------
app.get('/api/anime/spotlight', async (req: Request, res: Response) => {
  const bypassCache = req.query.fresh === '1' || req.query.live === '1';
  if (!bypassCache && cachedSpotlightPayload && Date.now() - cachedSpotlightPayload.timestamp < 5 * 60 * 1000) {
    return res.json(cachedSpotlightPayload.data);
  }

  try {
    const [homeRes, recentRes] = await Promise.all([
      fetchBuffer(`${ANIKOTOTV_BASE}/home`, { Referer: `${ANIKOTOTV_BASE}/` }, 6000).catch(() => null),
      fetchBuffer(`${ANIKOTOTV_BASE}/filter?sort=latest-updated&page=1`, { Referer: `${ANIKOTOTV_BASE}/` }, 6000).catch(() => null),
    ]);

    const spotlightMap = homeRes && homeRes.status === 200
      ? parseHomeSpotlight(homeRes.data.toString('utf-8'))
      : new Map<string, ParsedSpotlightSlide>();

    const recentItems = recentRes && recentRes.status === 200
      ? deduplicateAnime(parseFilterHtml(recentRes.data.toString('utf-8')).data)
      : [];

    // Also inspect recentAnimeCache page 1 if available (may include mal_id / ani_id from upstream API)
    const cachedRecent = recentAnimeCache.get('1|24')?.data?.data;
    const pool = Array.isArray(cachedRecent) && cachedRecent.length > 0 ? cachedRecent : recentItems;

    const bySlug = new Map<string, any>();
    const byNormTitle = new Map<string, any>();
    for (const item of [...pool, ...seriesMetaCache.values()]) {
      if (!item?.id) continue;
      if (item.slug) {
        bySlug.set(item.slug, item);
        bySlug.set(item.slug.replace(/-[a-z0-9]{4,6}$/i, ''), item);
      }
      if (item.title) {
        byNormTitle.set(normalizeArtworkKey(item.title), item);
      }
    }

    // Resolve home spotlight slides to real AniKoto series IDs
    const resolvedFromHome: any[] = [];
    const slideEntries = Array.from(spotlightMap.values()).slice(0, 7);

    await Promise.all(
      slideEntries.map(async (slide) => {
        const slugBase = slide.slug.replace(/-[a-z0-9]{4,6}$/i, '');
        let matched =
          bySlug.get(slide.slug) ||
          bySlug.get(slugBase) ||
          (slide.title ? byNormTitle.get(normalizeArtworkKey(slide.title)) : undefined);

        if (!matched && slide.title) {
          try {
            const kwRes = await fetchBuffer(
              `${ANIKOTOTV_BASE}/filter?keyword=${encodeURIComponent(slide.title)}&page=1`,
              { Referer: `${ANIKOTOTV_BASE}/` },
              4500
            );
            if (kwRes.status === 200) {
              const kwItems = parseFilterHtml(kwRes.data.toString('utf-8')).data;
              matched =
                kwItems.find((x: any) => x.slug === slide.slug || x.slug.replace(/-[a-z0-9]{4,6}$/i, '') === slugBase) ||
                kwItems[0];
            }
          } catch {
            // Non-fatal
          }
        }

        if (matched?.id) {
          const merged = {
            ...matched,
            title: matched.title || slide.title || '',
            alternative: matched.alternative || slide.alternative || '',
            poster: matched.poster || slide.background_image,
            background_image: slide.background_image || matched.background_image,
            description: matched.description || slide.description,
            score: slide.score || matched.score,
            year: slide.year || matched.year,
            episodes: slide.episodes || matched.episodes,
            terms_by_type: {
              ...matched.terms_by_type,
              type: slide.type ? [slide.type] : matched.terms_by_type?.type || ['TV'],
            },
          };
          resolvedFromHome.push(merged);
        }
      })
    );

    // Combine home spotlight slides + top recent items, deduplicated
    const combined: any[] = [];
    const seenIds = new Set<number>();
    for (const item of [...resolvedFromHome, ...pool.slice(0, 6)]) {
      if (!item?.id || seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      combined.push(item);
      if (combined.length >= 8) break;
    }

    // Ensure top items have descriptions, ratings, and genres if missing
    await Promise.all(
      combined.slice(0, 6).map(async (item, idx) => {
        if (!item.description || !item.rating) {
          try {
            const meta = await fetchTooltipMeta(item.id);
            if (meta) {
              const genres = meta.genres?.length > 0 ? meta.genres : item.terms_by_type?.genre || [];
              combined[idx] = {
                ...item,
                description: meta.description || item.description,
                year: meta.year || item.year,
                score: meta.score || item.score,
                rating: meta.rating || item.rating,
                status: meta.status || item.status,
                is_adult: Boolean(item.is_adult) || Boolean(meta.is_adult) || detectAdultOrEcchi({ genres, rating: meta.rating }),
                terms_by_type: {
                  ...item.terms_by_type,
                  genre: genres,
                },
              };
            }
          } catch {
            // Non-fatal
          }
        }
      })
    );

    const enriched = await enrichSpotlightItems(combined);
    // Prioritize slides with real ClearLogo + crisp HD non-thumbnail backdrop artwork first
    enriched.sort((a, b) => {
      const hasGoodBgA = a.background_image && !isLowResThumbnailUrl(a.background_image);
      const hasGoodBgB = b.background_image && !isLowResThumbnailUrl(b.background_image);
      const scoreA = (a.clear_logo ? 4 : 0) + (hasGoodBgA ? 2 : 0) + (a.description ? 1 : 0);
      const scoreB = (b.clear_logo ? 4 : 0) + (hasGoodBgB ? 2 : 0) + (b.description ? 1 : 0);
      return scoreB - scoreA;
    });

    const finalSlides = enriched.slice(0, 6);
    for (const item of finalSlides) {
      if (item?.id) {
        const existing = seriesMetaCache.get(item.id) || {};
        seriesMetaCache.set(item.id, { ...existing, ...item });
      }
    }

    const payload = { ok: true, data: finalSlides, updatedAt: Date.now() };
    if (finalSlides.length > 0) {
      cachedSpotlightPayload = { data: payload, timestamp: Date.now() };
    }
    return res.json(payload);
  } catch (err: any) {
    console.error('Spotlight endpoint error:', err.message);
    return res.status(500).json({ ok: false, data: [], error: err.message });
  }
});

// -------------------------------------------------------------
// 1A-artwork. API: Real-Time Single Anime Artwork & Logo Hydration (/api/anime/artwork)
// -------------------------------------------------------------
app.get('/api/anime/artwork', async (req: Request, res: Response) => {
  const animeId = parseInt(String(req.query.id || '0'), 10) || 0;
  const title = String(req.query.title || '').trim();
  const alternative = String(req.query.alternative || '').trim();
  const aniId = String(req.query.aniId || '').trim() || undefined;
  const malId = String(req.query.malId || '').trim() || undefined;
  const year = parseInt(String(req.query.year || '0'), 10) || undefined;
  const forceFresh = req.query.fresh === '1';

  const cachedMeta = animeId > 0 ? seriesMetaCache.get(animeId) : undefined;
  const effectiveTitle = title || cachedMeta?.title || '';
  if (!effectiveTitle && !aniId && !malId) {
    return res.status(400).json({ ok: false, error: 'title or id is required' });
  }

  const cacheKey = `${animeId}|${normalizeArtworkKey(effectiveTitle)}|${aniId || ''}|${malId || ''}`;
  const cached = !forceFresh ? resolvedArtworkPackageCache.get(cacheKey) : undefined;
  if (cached && Date.now() - cached.timestamp < 5 * 60 * 1000) {
    return res.json(cached.data);
  }

  try {
    const resolved = await resolveBestAnimeArtwork({
      ...(cachedMeta || {}),
      id: animeId || cachedMeta?.id || 0,
      title: effectiveTitle,
      alternative: alternative || cachedMeta?.alternative || '',
      ani_id: aniId || cachedMeta?.ani_id,
      mal_id: malId || cachedMeta?.mal_id,
      year: year || cachedMeta?.year,
    });

    if (animeId > 0 && resolved) {
      const existing = seriesMetaCache.get(animeId) || {};
      seriesMetaCache.set(animeId, { ...existing, ...resolved });
    }

    const payload = {
      ok: true,
      data: {
        id: animeId,
        ani_id: resolved.ani_id,
        mal_id: resolved.mal_id,
        clean_title: resolved.clean_title,
        clear_logo: resolved.clear_logo,
        background_image: resolved.background_image,
        poster: resolved.poster,
        is_adult: Boolean(resolved.is_adult),
        genres: resolved.terms_by_type?.genre || [],
        updatedAt: Date.now(),
      },
    };
    resolvedArtworkPackageCache.set(cacheKey, { data: payload, timestamp: Date.now() });
    return res.json(payload);
  } catch (err: any) {
    return res.status(502).json({ ok: false, error: err?.message || 'Artwork lookup failed' });
  }
});

// -------------------------------------------------------------
// 1A-image-proxy. API: Safe Cached Artwork/Logo Image Proxy (/api/anime/image-proxy)
// -------------------------------------------------------------
const ALLOWED_ARTWORK_HOSTS = [
  'image.tmdb.org',
  'artworks.thetvdb.com',
  's4.anilist.co',
  'media.kitsu.app',
  'cdn.anipixcdn.co',
  'images.metahub.space',
  'assets.fanart.tv',
  'cdn.myanimelist.net',
];

app.get('/api/anime/image-proxy', async (req: Request, res: Response) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!rawUrl) {
    return res.status(400).send('Missing url');
  }

  let parsed: URL;
  try {
    parsed = assertSafeExternalUrl(rawUrl, ALLOWED_ARTWORK_HOSTS);
  } catch (err: any) {
    return res.status(403).send(err?.message || 'Blocked image host');
  }

  const cached = imageProxyCache.get(rawUrl);
  if (cached && Date.now() - cached.timestamp < 15 * 60 * 1000) {
    res.setHeader('Content-Type', cached.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.send(cached.data);
  }

  try {
    const customHeaders: Record<string, string> = {
      Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8',
    };
    if (parsed.hostname.includes('thetvdb.com')) {
      customHeaders.Referer = 'https://www.thetvdb.com/';
      customHeaders.Origin = 'https://www.thetvdb.com';
    } else if (parsed.hostname.includes('anipixcdn.co')) {
      customHeaders.Referer = `${ANIKOTOTV_BASE}/`;
      customHeaders.Origin = ANIKOTOTV_BASE;
    } else if (parsed.hostname.includes('tmdb.org')) {
      customHeaders.Referer = 'https://www.themoviedb.org/';
      customHeaders.Origin = 'https://www.themoviedb.org';
    } else {
      customHeaders.Referer = `${parsed.origin}/`;
      customHeaders.Origin = parsed.origin;
    }

    const upstream = await fetchBuffer(rawUrl, customHeaders, 8000);
    const ct = String(upstream.headers['content-type'] || '').toLowerCase();
    if (upstream.status !== 200 || (!ct.startsWith('image/') && upstream.data.length < 100)) {
      return res.status(upstream.status >= 400 ? upstream.status : 502).send('Upstream artwork unavailable');
    }

    const contentType = ct.startsWith('image/') ? ct : 'image/png';
    if (imageProxyCache.size >= 60) {
      const oldestKey = imageProxyCache.keys().next().value;
      if (oldestKey) imageProxyCache.delete(oldestKey);
    }
    imageProxyCache.set(rawUrl, { contentType, data: upstream.data, timestamp: Date.now() });

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.send(upstream.data);
  } catch (err: any) {
    return res.status(502).send(err?.message || 'Artwork proxy failed');
  }
});

// -------------------------------------------------------------
// 1A-seasons. API: Franchise Seasons & Sequels (/api/anime/seasons)
// -------------------------------------------------------------
interface SeasonEntryPayload {
  animeId: number;
  anilistId?: number;
  malId?: number;
  title: string;
  seasonLabel?: string;
  poster: string;
  year?: number;
  format?: string;
  episodes?: string;
  isCurrent: boolean;
}

const seasonsApiCache = new Map<string, { data: { ok: boolean; seasons: SeasonEntryPayload[] }; timestamp: number }>();
const SEASONS_CACHE_TTL = 30 * 60 * 1000;

function postJsonBuffer(
  targetUrl: string,
  bodyObj: any,
  timeoutMs = 6000
): Promise<{ status: number; data: Buffer }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finishResolve = (val: { status: number; data: Buffer }) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const finishReject = (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    try {
      const u = new URL(targetUrl);
      const payload = JSON.stringify(bodyObj);
      const req = https.request(
        {
          hostname: u.hostname,
          port: 443,
          path: u.pathname + u.search,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Content-Length': Buffer.byteLength(payload),
            'User-Agent': 'ReAnime-Web/1.0',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            finishResolve({ status: res.statusCode || 500, data: Buffer.concat(chunks) });
          });
          res.on('error', finishReject);
        }
      );

      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`POST timeout after ${timeoutMs}ms for ${u.hostname}`));
      });
      req.on('error', finishReject);
      req.write(payload);
      req.end();
    } catch (err: any) {
      finishReject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function queryAniListGraphQL(query: string, variables: Record<string, any>): Promise<any | null> {
  try {
    const res = await postJsonBuffer('https://graphql.anilist.co', { query, variables }, 6000);
    if (res.status !== 200) return null;
    const parsed = JSON.parse(res.data.toString('utf-8'));
    if (parsed?.errors && !parsed?.data) return null;
    return parsed?.data || null;
  } catch {
    return null;
  }
}

const ANILIST_MEDIA_2HOP_FIELDS = `
  id
  idMal
  type
  format
  status
  episodes
  seasonYear
  startDate { year }
  title { romaji english native }
  coverImage { large medium }
  relations {
    edges {
      relationType
      node {
        id
        idMal
        type
        format
        status
        episodes
        seasonYear
        startDate { year }
        title { romaji english native }
        coverImage { large medium }
        relations {
          edges {
            relationType
            node {
              id
              idMal
              type
              format
              status
              episodes
              seasonYear
              startDate { year }
              title { romaji english native }
              coverImage { large medium }
            }
          }
        }
      }
    }
  }
`;

function extractSeasonSignature(rawTitle: string): {
  seasonNum: number | null;
  partNum: number | null;
  isMovie: boolean;
  isOva: boolean;
} {
  const s = cleanDisplayAnimeTitle(rawTitle || '').toLowerCase();
  const isMovie = /\b(movie|the movie|film|gekijouban)\b/i.test(s);
  const isOva = /\b(ova|oad)\b/i.test(s);

  let seasonNum: number | null = null;
  const sMatch =
    s.match(/\bseason\s*(\d{1,2})\b/i) ||
    s.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/i) ||
    s.match(/\bs(\d{1,2})\b/i);
  if (sMatch) {
    seasonNum = parseInt(sMatch[1], 10);
  } else {
    const romanMatch = s.match(/(?:^|[\s:])(ii|iii|iv|v|vi)(?:\s|$|:|-)/i);
    if (romanMatch) {
      const map: Record<string, number> = { ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };
      seasonNum = map[romanMatch[1].toLowerCase()] || null;
    } else {
      const trailingNum = s.match(/\s([2-9])$/);
      if (trailingNum && !/\b(?:100|86|99|00|365)\b/.test(s.slice(-4))) {
        seasonNum = parseInt(trailingNum[1], 10);
      }
    }
  }

  let partNum: number | null = null;
  const partMatch = s.match(/\b(?:part|cour)\s*(\d{1,2})\b/i);
  if (partMatch) {
    partNum = parseInt(partMatch[1], 10);
  }

  return { seasonNum, partNum, isMovie, isOva };
}

function deriveBaseFranchiseTitle(rawTitle: string): string {
  let t = cleanDisplayAnimeTitle(rawTitle || '');
  t = t
    .replace(/\bSeason\s*\d+\b/gi, '')
    .replace(/\b\d+(?:st|nd|rd|th)\s+Season\b/gi, '')
    .replace(/\b(?:Part|Cour)\s*\d+\b/gi, '')
    .replace(/\bFinal\s+Season\b/gi, '')
    .replace(/(?:\s+|^)(?:II|III|IV|V|VI)\s*(?::.*)?$/i, '')
    .replace(/:\s*[^:]+$/, (sub) => {
      // Strip subtitles like ": Arise from the Shadow" when keeping base search phrase
      return t.indexOf(':') >= 4 ? '' : sub;
    })
    .replace(/[-–—]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t || cleanDisplayAnimeTitle(rawTitle || '');
}

function tokenizeTitleWords(s: string): string[] {
  const stop = new Set(['the', 'of', 'a', 'an', 'in', 'to', 'and', 'no', 'wa', 'ga', 'ni', 'wo']);
  return normalizeArtworkKey(s)
    .split(' ')
    .filter((w) => w.length >= 2 && !stop.has(w));
}

function scoreAniListRootCandidate(node: any, targetTitle: string, targetAlt?: string, targetYear?: number): number {
  const nodeEng = cleanDisplayAnimeTitle(node?.title?.english || '');
  const nodeRom = cleanDisplayAnimeTitle(node?.title?.romaji || '');
  const tClean = cleanDisplayAnimeTitle(targetTitle);
  const aClean = cleanDisplayAnimeTitle(targetAlt || '');

  const tNorm = normalizeArtworkKey(tClean);
  const aNorm = normalizeArtworkKey(aClean);
  const eNorm = normalizeArtworkKey(nodeEng);
  const rNorm = normalizeArtworkKey(nodeRom);

  let score = 0;
  if (tNorm && (eNorm === tNorm || rNorm === tNorm)) score += 300;
  else if (aNorm && (eNorm === aNorm || rNorm === aNorm)) score += 260;
  else if (tNorm && (eNorm.includes(tNorm) || tNorm.includes(eNorm) || rNorm.includes(tNorm) || tNorm.includes(rNorm))) {
    score += 140;
  }

  const targetSig = extractSeasonSignature(tClean);
  const nodeSig = extractSeasonSignature(nodeEng || nodeRom);
  if (targetSig.seasonNum !== null) {
    if (nodeSig.seasonNum === targetSig.seasonNum) score += 120;
    else if (nodeSig.seasonNum !== null && nodeSig.seasonNum !== targetSig.seasonNum) score -= 250;
    else if (nodeSig.seasonNum === null) score -= 90;
  } else if (nodeSig.seasonNum !== null && nodeSig.seasonNum >= 2) {
    score -= 180;
  }

  const nodeYear = node?.seasonYear || node?.startDate?.year;
  if (targetYear && nodeYear) {
    if (nodeYear === targetYear) score += 100;
    else if (Math.abs(nodeYear - targetYear) <= 1) score += 40;
    else score -= 120;
  }

  return score;
}

function scoreAniKotoCandidateForAniNode(cand: any, aniNode: any): number {
  const aniEng = cleanDisplayAnimeTitle(aniNode?.title?.english || '');
  const aniRom = cleanDisplayAnimeTitle(aniNode?.title?.romaji || '');
  const aniTitles = [aniEng, aniRom].filter(Boolean);

  const candTitle = cleanDisplayAnimeTitle(cand?.title || '');
  const candAlt = cleanDisplayAnimeTitle(cand?.alternative || '');
  const candTitles = [candTitle, candAlt].filter(Boolean);
  if (aniTitles.length === 0 || candTitles.length === 0) return -1000;

  let bestTextScore = 0;
  for (const at of aniTitles) {
    const aNorm = normalizeArtworkKey(at);
    const aWords = tokenizeTitleWords(at);
    for (const ct of candTitles) {
      const cNorm = normalizeArtworkKey(ct);
      if (!aNorm || !cNorm) continue;
      if (aNorm === cNorm) {
        bestTextScore = Math.max(bestTextScore, 350);
        continue;
      }
      const cWords = tokenizeTitleWords(ct);
      if (aWords.length > 0 && cWords.length > 0) {
        const overlap = aWords.filter((w) => cWords.includes(w)).length;
        const union = new Set([...aWords, ...cWords]).size;
        const jaccard = union > 0 ? overlap / union : 0;
        const containment = overlap / Math.max(1, Math.min(aWords.length, cWords.length));
        if (containment >= 0.65) {
          bestTextScore = Math.max(bestTextScore, Math.round(140 + jaccard * 160));
        }
      }
    }
  }

  if (bestTextScore < 130) return -500;

  const aniSig = extractSeasonSignature(aniEng || aniRom);
  const candSig = extractSeasonSignature(candTitle || candAlt);

  // Strict season/part mismatch guard
  if (aniSig.seasonNum !== null && candSig.seasonNum !== null && aniSig.seasonNum !== candSig.seasonNum) {
    return -1000;
  }
  if (aniSig.seasonNum === null && candSig.seasonNum !== null && candSig.seasonNum >= 2) {
    return -1000;
  }
  if (aniSig.seasonNum !== null && aniSig.seasonNum >= 2 && candSig.seasonNum === null) {
    // Allow only if cand has distinctive subtitle words from aniNode or exact year match
    const aniWords = tokenizeTitleWords(aniEng || aniRom);
    const candWords = tokenizeTitleWords(candTitle || candAlt);
    const extraInAni = aniWords.filter((w) => !candWords.includes(w));
    const aniYear = aniNode?.seasonYear || aniNode?.startDate?.year;
    if (extraInAni.length > 0 && (!cand.year || !aniYear || cand.year !== aniYear)) {
      return -500;
    }
  }

  if (aniSig.partNum !== null && candSig.partNum !== null && aniSig.partNum !== candSig.partNum) {
    return -800;
  }

  let score = bestTextScore;
  if (aniSig.seasonNum !== null && candSig.seasonNum === aniSig.seasonNum) score += 100;
  if (aniSig.partNum !== null && candSig.partNum === aniSig.partNum) score += 60;

  const candType = String(cand?.terms_by_type?.type?.[0] || '').toUpperCase();
  const aniFormat = String(aniNode?.format || '').toUpperCase();
  if (aniFormat === 'MOVIE') {
    if (candType === 'MOVIE' || candSig.isMovie) score += 80;
    else if (candType === 'TV') score -= 140;
  } else if (aniFormat === 'TV' || aniFormat === 'TV_SHORT') {
    if (candType === 'TV') score += 60;
    else if (candType === 'MOVIE') score -= 160;
  } else if (aniFormat === 'OVA' && candType === 'OVA') {
    score += 60;
  }

  const aniYear = aniNode?.seasonYear || aniNode?.startDate?.year;
  if (cand.year && aniYear) {
    if (cand.year === aniYear) score += 100;
    else if (Math.abs(cand.year - aniYear) >= 2) score -= 160;
  }

  const candEps = cand.episodes ? parseInt(String(cand.episodes), 10) : 0;
  const aniEps = aniNode?.episodes ? Number(aniNode.episodes) : 0;
  if (candEps > 0 && aniEps > 0 && candEps === aniEps) {
    score += 45;
  }

  return score;
}

function formatSeasonLabel(rawTitle: string, format: string | undefined, tvIndex: number, totalTvCount: number): string {
  const sig = extractSeasonSignature(rawTitle);
  const fmt = (format || 'TV').toUpperCase();

  if (fmt === 'MOVIE' || sig.isMovie) {
    return 'Movie';
  }
  if (fmt === 'OVA' || sig.isOva) {
    return 'OVA';
  }
  if (sig.seasonNum !== null) {
    return sig.partNum ? `Season ${sig.seasonNum} · Part ${sig.partNum}` : `Season ${sig.seasonNum}`;
  }
  if (sig.partNum !== null) {
    return `Part ${sig.partNum}`;
  }
  if (totalTvCount > 1 && tvIndex >= 0) {
    return `Season ${tvIndex + 1}`;
  }
  if (fmt === 'ONA') return 'ONA';
  return 'Season 1';
}

app.get('/api/anime/seasons', async (req: Request, res: Response) => {
  const currentAnimeId = parseInt(String(req.query.animeId || ''), 10);
  if (!currentAnimeId || Number.isNaN(currentAnimeId)) {
    return res.status(400).json({ ok: false, seasons: [], error: 'Valid animeId is required' });
  }

  const cachedMeta = seriesMetaCache.get(currentAnimeId);
  const rawTitle = cleanDisplayAnimeTitle(String(req.query.title || cachedMeta?.title || '').trim());
  const rawAlternative = cleanDisplayAnimeTitle(String(req.query.alternative || cachedMeta?.alternative || '').trim());
  const aniIdNum = parseInt(String(req.query.aniId || cachedMeta?.ani_id || ''), 10) || undefined;
  const malIdNum = parseInt(String(req.query.malId || cachedMeta?.mal_id || ''), 10) || undefined;
  const targetYear = parseInt(String(req.query.year || cachedMeta?.year || ''), 10) || undefined;

  const cacheKey = String(currentAnimeId);
  const cached = seasonsApiCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < SEASONS_CACHE_TTL) {
    return res.json(cached.data);
  }

  const currentFallbackEntry: SeasonEntryPayload = {
    animeId: currentAnimeId,
    anilistId: aniIdNum,
    malId: malIdNum,
    title: rawTitle || `Anime #${currentAnimeId}`,
    seasonLabel: undefined,
    poster: cachedMeta?.poster || '',
    year: targetYear,
    format: String(cachedMeta?.terms_by_type?.type?.[0] || 'TV').toUpperCase(),
    episodes: cachedMeta?.episodes ? String(cachedMeta.episodes) : undefined,
    isCurrent: true,
  };

  try {
    // 1. Fetch root AniList Media + 2 hops of relations
    let rootMedia: any = null;

    if (aniIdNum) {
      const data = await queryAniListGraphQL(
        `query ($id: Int) { Media(id: $id, type: ANIME) { ${ANILIST_MEDIA_2HOP_FIELDS} } }`,
        { id: aniIdNum }
      );
      rootMedia = data?.Media || null;
    }

    if (!rootMedia && malIdNum) {
      const data = await queryAniListGraphQL(
        `query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { ${ANILIST_MEDIA_2HOP_FIELDS} } }`,
        { idMal: malIdNum }
      );
      rootMedia = data?.Media || null;
    }

    if (!rootMedia && rawTitle) {
      const searchData = await queryAniListGraphQL(
        `query ($search: String) {
          Page(perPage: 6) {
            media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
              ${ANILIST_MEDIA_2HOP_FIELDS}
            }
          }
        }`,
        { search: rawTitle }
      );
      const candidates = Array.isArray(searchData?.Page?.media) ? searchData.Page.media : [];
      if (candidates.length > 0) {
        candidates.sort(
          (a: any, b: any) =>
            scoreAniListRootCandidate(b, rawTitle, rawAlternative, targetYear) -
            scoreAniListRootCandidate(a, rawTitle, rawAlternative, targetYear)
        );
        if (scoreAniListRootCandidate(candidates[0], rawTitle, rawAlternative, targetYear) >= 100) {
          rootMedia = candidates[0];
        }
      }
    }

    const collectedNodes = new Map<number, any>();
    const expandedIds = new Set<number>();
    const ALLOWED_FORMATS = new Set(['TV', 'TV_SHORT', 'ONA', 'OVA', 'MOVIE']);
    const BACKBONE_RELS = new Set(['PREQUEL', 'SEQUEL']);
    const SIDE_RELS = new Set(['PREQUEL', 'SEQUEL', 'PARENT', 'SIDE_STORY']);

    const absorbMediaTree = (node: any, depth: number, frontierQueue: Set<number>) => {
      if (!node?.id || node.type !== 'ANIME') return;
      const fmt = String(node.format || '').toUpperCase();
      if (fmt && !ALLOWED_FORMATS.has(fmt) && node.id !== rootMedia?.id) return;
      if (!collectedNodes.has(node.id)) {
        collectedNodes.set(node.id, node);
      }

      const edges = Array.isArray(node.relations?.edges) ? node.relations.edges : [];
      if (node.relations && Array.isArray(node.relations.edges)) {
        expandedIds.add(node.id);
      }

      const allowedRels = depth === 0 ? SIDE_RELS : BACKBONE_RELS;
      for (const edge of edges) {
        const relType = String(edge?.relationType || '').toUpperCase();
        const child = edge?.node;
        if (!child?.id || child.type !== 'ANIME') continue;
        if (!allowedRels.has(relType)) continue;
        const cFmt = String(child.format || '').toUpperCase();
        if (cFmt && !ALLOWED_FORMATS.has(cFmt)) continue;

        if (!collectedNodes.has(child.id)) {
          collectedNodes.set(child.id, child);
        }
        if (BACKBONE_RELS.has(relType)) {
          if (child.relations?.edges) {
            absorbMediaTree(child, depth + 1, frontierQueue);
          } else if (!expandedIds.has(child.id)) {
            frontierQueue.add(child.id);
          }
        }
      }
    };

    if (rootMedia) {
      let frontier = new Set<number>();
      absorbMediaTree(rootMedia, 0, frontier);

      // Walk up to 2 extra batched hops along PREQUEL/SEQUEL backbone (covers 6+ season franchises cleanly)
      for (let hop = 0; hop < 2 && frontier.size > 0; hop++) {
        const batchIds = Array.from(frontier).filter((id) => !expandedIds.has(id)).slice(0, 8);
        frontier = new Set<number>();
        if (batchIds.length === 0) break;

        const batchData = await queryAniListGraphQL(
          `query ($ids: [Int]) {
            Page(perPage: 10) {
              media(id_in: $ids, type: ANIME) {
                ${ANILIST_MEDIA_2HOP_FIELDS}
              }
            }
          }`,
          { ids: batchIds }
        );
        const batchList = Array.isArray(batchData?.Page?.media) ? batchData.Page.media : [];
        for (const m of batchList) {
          absorbMediaTree(m, hop + 2, frontier);
        }
      }
    }

    // Filter out unreleased future seasons unless it's the current entry
    const aniNodes = Array.from(collectedNodes.values()).filter((n) => {
      if (rootMedia && n.id === rootMedia.id) return true;
      return String(n.status || '').toUpperCase() !== 'NOT_YET_RELEASED';
    });

    // 2. Map AniList nodes to playable AniKoto IDs
    const matchedEntries = new Map<number, { entry: SeasonEntryPayload; score: number }>();

    if (rootMedia) {
      matchedEntries.set(currentAnimeId, {
        entry: {
          animeId: currentAnimeId,
          anilistId: rootMedia.id,
          malId: rootMedia.idMal || malIdNum,
          title: cleanDisplayAnimeTitle(rootMedia.title?.english || rootMedia.title?.romaji || rawTitle) || currentFallbackEntry.title,
          poster: cachedMeta?.poster || rootMedia.coverImage?.large || rootMedia.coverImage?.medium || '',
          year: rootMedia.seasonYear || rootMedia.startDate?.year || targetYear,
          format: String(rootMedia.format || currentFallbackEntry.format || 'TV').toUpperCase(),
          episodes: rootMedia.episodes ? String(rootMedia.episodes) : currentFallbackEntry.episodes,
          isCurrent: true,
        },
        score: 9999,
      });
    } else {
      matchedEntries.set(currentAnimeId, { entry: currentFallbackEntry, score: 9999 });
    }

    const otherNodes = aniNodes.filter((n) => !rootMedia || n.id !== rootMedia.id).slice(0, 12);

    // Search AniKoto catalog in parallel for sibling seasons not already in seriesMetaCache
    const filterSearchCache = new Map<string, any[]>();
    const searchAniKotoCached = async (kw: string): Promise<any[]> => {
      const k = kw.trim().toLowerCase();
      if (!k) return [];
      if (filterSearchCache.has(k)) return filterSearchCache.get(k)!;
      try {
        const up = await fetchBuffer(
          `${ANIKOTOTV_BASE}/filter?keyword=${encodeURIComponent(kw)}&page=1`,
          { Referer: `${ANIKOTOTV_BASE}/` },
          4500
        );
        if (up.status === 200) {
          const parsed = parseFilterHtml(up.data.toString('utf-8')).data;
          filterSearchCache.set(k, parsed);
          for (const item of parsed) {
            if (item?.id) {
              const ex = seriesMetaCache.get(item.id) || {};
              seriesMetaCache.set(item.id, { ...ex, ...item });
            }
          }
          return parsed;
        }
      } catch {
        // Non-fatal
      }
      filterSearchCache.set(k, []);
      return [];
    };

    const allCachedPool = Array.from(seriesMetaCache.values());

    await Promise.all(
      otherNodes.map(async (node) => {
        // Check local cache first
        let bestCand: any = null;
        let bestScore = -Infinity;

        for (const c of allCachedPool) {
          if (!c?.id || c.id === currentAnimeId) continue;
          if (c.ani_id && Number(c.ani_id) === Number(node.id)) {
            bestCand = c;
            bestScore = 1000;
            break;
          }
          if (node.idMal && c.mal_id && Number(c.mal_id) === Number(node.idMal)) {
            bestCand = c;
            bestScore = 950;
            break;
          }
          const sc = scoreAniKotoCandidateForAniNode(c, node);
          if (sc > bestScore) {
            bestScore = sc;
            bestCand = c;
          }
        }

        if (bestScore < 320) {
          const queries = [
            cleanDisplayAnimeTitle(node.title?.english || ''),
            cleanDisplayAnimeTitle(node.title?.romaji || ''),
          ].filter((q, idx, arr) => Boolean(q) && arr.indexOf(q) === idx);

          for (const q of queries) {
            const results = await searchAniKotoCached(q);
            for (const c of results) {
              if (!c?.id || c.id === currentAnimeId) continue;
              const sc = scoreAniKotoCandidateForAniNode(c, node);
              if (sc > bestScore) {
                bestScore = sc;
                bestCand = c;
              }
            }
            if (bestScore >= 320) break;
          }
        }

        if (bestCand && bestScore >= 140) {
          const entry: SeasonEntryPayload = {
            animeId: bestCand.id,
            anilistId: node.id,
            malId: node.idMal || (bestCand.mal_id ? Number(bestCand.mal_id) : undefined),
            title: cleanDisplayAnimeTitle(node.title?.english || bestCand.title || node.title?.romaji || ''),
            poster: bestCand.poster || node.coverImage?.large || node.coverImage?.medium || '',
            year: node.seasonYear || node.startDate?.year || bestCand.year,
            format: String(node.format || bestCand.terms_by_type?.type?.[0] || 'TV').toUpperCase(),
            episodes: node.episodes ? String(node.episodes) : bestCand.episodes ? String(bestCand.episodes) : undefined,
            isCurrent: false,
          };

          const existing = matchedEntries.get(bestCand.id);
          if (!existing || bestScore > existing.score) {
            matchedEntries.set(bestCand.id, { entry, score: bestScore });
          }
        }
      })
    );

    // 3. Fallback when AniList missed or returned <= 1 matched entry: search AniKoto directly by base title
    if (matchedEntries.size <= 1 && rawTitle) {
      const baseTitle = deriveBaseFranchiseTitle(rawTitle);
      const baseNorm = normalizeArtworkKey(baseTitle);
      if (baseNorm.length >= 3) {
        const baseResults = await searchAniKotoCached(baseTitle);
        for (const item of baseResults) {
          if (!item?.id || matchedEntries.has(item.id)) continue;
          const itemNorm = normalizeArtworkKey(item.title || '');
          const itemAltNorm = normalizeArtworkKey(item.alternative || '');
          const fmt = String(item.terms_by_type?.type?.[0] || 'TV').toUpperCase();
          if (!['TV', 'ONA', 'OVA', 'MOVIE', 'ANIME'].includes(fmt)) continue;
          if (itemNorm.startsWith(baseNorm) || itemAltNorm.startsWith(baseNorm)) {
            matchedEntries.set(item.id, {
              entry: {
                animeId: item.id,
                malId: item.mal_id ? Number(item.mal_id) : undefined,
                title: cleanDisplayAnimeTitle(item.title),
                poster: item.poster || '',
                year: item.year,
                format: fmt === 'ANIME' ? 'TV' : fmt,
                episodes: item.episodes ? String(item.episodes) : undefined,
                isCurrent: false,
              },
              score: 150,
            });
          }
        }
      }
    }

    // 4. Sort chronologically & compute clean season labels
    const rawList = Array.from(matchedEntries.values()).map((x) => x.entry);
    const formatPriority = (fmt?: string) => {
      const f = (fmt || 'TV').toUpperCase();
      if (f === 'TV' || f === 'TV_SHORT' || f === 'ONA') return 0;
      if (f === 'MOVIE') return 1;
      return 2;
    };

    rawList.sort((a, b) => {
      const yA = a.year || 9999;
      const yB = b.year || 9999;
      if (yA !== yB) return yA - yB;
      const sigA = extractSeasonSignature(a.title);
      const sigB = extractSeasonSignature(b.title);
      if ((sigA.seasonNum || 1) !== (sigB.seasonNum || 1)) {
        return (sigA.seasonNum || 1) - (sigB.seasonNum || 1);
      }
      const fDiff = formatPriority(a.format) - formatPriority(b.format);
      if (fDiff !== 0) return fDiff;
      return (a.anilistId || a.animeId) - (b.anilistId || b.animeId);
    });

    const tvEntries = rawList.filter((s) => {
      const f = (s.format || 'TV').toUpperCase();
      return (f === 'TV' || f === 'TV_SHORT' || f === 'ONA') && !extractSeasonSignature(s.title).isMovie;
    });

    const seasons = rawList.map((item) => {
      const tvIdx = tvEntries.indexOf(item);
      return {
        ...item,
        seasonLabel: formatSeasonLabel(item.title, item.format, tvIdx, tvEntries.length),
      };
    });

    const payload = { ok: true, seasons };
    if (seasons.length > 0) {
      seasonsApiCache.set(cacheKey, { data: payload, timestamp: Date.now() });
    }
    return res.json(payload);
  } catch (err: any) {
    console.error('Seasons endpoint error:', err?.message || err);
    return res.json({
      ok: true,
      seasons: [{ ...currentFallbackEntry, seasonLabel: formatSeasonLabel(currentFallbackEntry.title, currentFallbackEntry.format, 0, 1) }],
    });
  }
});

app.get('/api/anime/home-categories', async (req: Request, res: Response) => {
  const dayKey = Math.floor(Date.now() / (24 * 60 * 60 * 1000));
  const forceShuffle = req.query.shuffle === '1';
  const cacheBucket = forceShuffle ? `${dayKey}-${Math.floor(Date.now() / 1000)}` : String(dayKey);

  const cached = !forceShuffle ? homeCategoriesCache.get(cacheBucket) : null;
  if (cached && cached.dayKey === dayKey) {
    return res.json(cached.data);
  }

  try {
    const seedBase = forceShuffle ? Date.now() : dayKey * 2654435761;
    const pickedRotating = seededShuffle(HOME_ROTATING_CATEGORIES, seedBase).slice(0, 8);
    const chosenCategories = [...HOME_CORE_CATEGORIES, ...pickedRotating];

    const results = await Promise.allSettled(
      chosenCategories.map(async (cat, idx) => {
        const gid = ANIKOTO_GENRE_MAP[cat.key];
        if (!gid) return null;

        // Fetch both page 1 (popular recurring favorites) and a daily-rotated page (2..5)
        const pagePick = ((seedBase + idx * 7919) % 4) + 2;
        const sortModes = ['most-viewed', 'score', 'latest-updated', 'default'];
        const sortPick = sortModes[(seedBase + idx * 31) % sortModes.length];

        const popularParams = new URLSearchParams();
        popularParams.append('genre[]', gid);
        popularParams.append('sort', 'most-viewed');
        popularParams.append('page', '1');

        const rotatingParams = new URLSearchParams();
        rotatingParams.append('genre[]', gid);
        rotatingParams.append('sort', sortPick);
        rotatingParams.append('page', String(pagePick));

        const [popRes, rotRes] = await Promise.allSettled([
          fetchBuffer(`${ANIKOTOTV_BASE}/filter?${popularParams.toString()}`, { Referer: `${ANIKOTOTV_BASE}/` }, 6500),
          fetchBuffer(`${ANIKOTOTV_BASE}/filter?${rotatingParams.toString()}`, { Referer: `${ANIKOTOTV_BASE}/` }, 6500),
        ]);

        const popItems =
          popRes.status === 'fulfilled' && popRes.value.status === 200
            ? deduplicateAnime(parseFilterHtml(popRes.value.data.toString('utf-8')).data)
            : [];

        let rotItems =
          rotRes.status === 'fulfilled' && rotRes.value.status === 200
            ? deduplicateAnime(parseFilterHtml(rotRes.value.data.toString('utf-8')).data)
            : [];

        if (rotItems.length < 8) {
          const fallbackParams = new URLSearchParams();
          fallbackParams.append('genre[]', gid);
          fallbackParams.append('sort', 'default');
          fallbackParams.append('page', '2');
          const fallbackRes = await fetchBuffer(`${ANIKOTOTV_BASE}/filter?${fallbackParams.toString()}`, {
            Referer: `${ANIKOTOTV_BASE}/`,
          }, 6000).catch(() => null);
          if (fallbackRes && fallbackRes.status === 200) {
            rotItems = deduplicateAnime([...rotItems, ...parseFilterHtml(fallbackRes.data.toString('utf-8')).data]);
          }
        }

        // Keep 6 recurring popular favorites from top-viewed page 1 so iconic series reappear across days
        const recurringPool = popItems.slice(0, 14);
        const recurringAnchors = seededShuffle(recurringPool, seedBase + idx * 131).slice(0, 6);
        const anchorIds = new Set(recurringAnchors.map((a: any) => a.id));

        // Fill remaining slots (up to 20 total) with daily randomized titles
        const freshCandidates = deduplicateAnime([...rotItems, ...popItems]).filter((item: any) => !anchorIds.has(item.id));
        const freshPicks = seededShuffle(freshCandidates, seedBase + idx * 104729).slice(0, 14);

        const combinedItems = seededShuffle([...recurringAnchors, ...freshPicks], seedBase + idx * 3571).slice(0, 20);

        for (const item of combinedItems) {
          if (item?.id) {
            const existing = seriesMetaCache.get(item.id) || {};
            seriesMetaCache.set(item.id, { ...existing, ...item });
          }
        }

        return {
          genre: getGenreDisplayName(cat.key),
          label: cat.label,
          subtitle: cat.subtitle,
          items: combinedItems,
        };
      })
    );

    const sections = results
      .filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled' && !!r.value && r.value.items.length > 0)
      .map((r) => r.value);

    const payload = {
      ok: true,
      dayKey,
      nextRefreshAt: (dayKey + 1) * 24 * 60 * 60 * 1000,
      sections,
    };

    if (!forceShuffle && sections.length > 0) {
      homeCategoriesCache.clear();
      homeCategoriesCache.set(cacheBucket, { dayKey, data: payload });
    }

    return res.json(payload);
  } catch (err: any) {
    console.error('Home categories fetch error:', err.message);
    return res.status(502).json({
      ok: false,
      error: err.message || 'Failed to fetch daily category sections',
      sections: [],
    });
  }
});

// -------------------------------------------------------------
// 2. API: Resolve stream from embedUrl (/api/player/resolve)
// -------------------------------------------------------------
app.get('/api/player/resolve', async (req: Request, res: Response) => {
  const rawEmbedUrl = req.query.embedUrl as string;
  if (!rawEmbedUrl) {
    return res.status(400).json({ ok: false, error: 'embedUrl parameter is required' });
  }

  try {
    let embedUrl = rawEmbedUrl;
    if (embedUrl.startsWith('anikoto-srv://')) {
      const resolved = await resolveAnikotoSrvToEmbedUrl(embedUrl);
      embedUrl = resolved.embedUrl;
    }

    const parsedEmbedUrl = assertSafeExternalUrl(embedUrl);
    embedUrl = parsedEmbedUrl.toString();

    // Step A: Fetch embed HTML
    const embedRes = await fetchBuffer(embedUrl, {
      Referer: `${ANIKOTOTV_BASE}/`,
      Origin: ANIKOTOTV_BASE,
    });
    if (embedRes.status !== 200) {
      return res.status(embedRes.status).json({
        ok: false,
        error: `Provider returned HTTP ${embedRes.status}`,
      });
    }

    const html = embedRes.data.toString('utf-8');

    // Step B: Extract data-id or realid from #megaplay-player
    const dataIdMatch = html.match(/id="megaplay-player"[^>]*data-id="([^"]+)"/);
    const dataRealIdMatch = html.match(/id="megaplay-player"[^>]*data-realid="([^"]+)"/);
    const dataId = dataIdMatch ? dataIdMatch[1] : null;
    const realId = dataRealIdMatch ? dataRealIdMatch[1] : null;

    if (!dataId) {
      return res.status(422).json({
        ok: false,
        error: 'Could not extract player stream ID from provider embed',
      });
    }

    // Step C: Fetch sources from MegaPlay API
    const getSourcesUrl = `https://megaplay.buzz/stream/getSources?id=${dataId}&platform=OTHER`;
    const sourcesRes = await fetchBuffer(getSourcesUrl, {
      Referer: embedUrl,
      Origin: 'https://megaplay.buzz',
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json',
    });

    if (sourcesRes.status !== 200) {
      return res.status(sourcesRes.status).json({
        ok: false,
        error: `MegaPlay getSources returned HTTP ${sourcesRes.status}`,
      });
    }

    const sourcesJson = JSON.parse(sourcesRes.data.toString('utf-8'));
    let masterM3u8Url = '';

    if (sourcesJson.enc) {
      // Step D: Decrypt stream URL
      const key = padBytes('i?LMTAx0Q6,:}50U', 32);
      const iv = padBytes("W0;27ToaUpl_P%'c", 16);
      const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
      const decrypted = Buffer.concat([
        decipher.update(b64UrlDecode(sourcesJson.enc)),
        decipher.final(),
      ]);
      const streamInfo = JSON.parse(decrypted.toString('utf-8'));
      masterM3u8Url = streamInfo.file || '';
    } else if (Array.isArray(sourcesJson.sources) && sourcesJson.sources[0]?.file) {
      masterM3u8Url = String(sourcesJson.sources[0].file);
    } else if (sourcesJson.sources?.file) {
      masterM3u8Url = String(sourcesJson.sources.file);
    } else if (typeof sourcesJson.file === 'string') {
      masterM3u8Url = sourcesJson.file;
    }

    if (!masterM3u8Url) {
      return res.status(422).json({
        ok: false,
        error: sourcesJson.message || 'No stream source returned by provider',
      });
    }

    // Step E: Construct proxied stream URL for local player
    const proxiedStreamUrl = `/api/player/hls-stream?url=${encodeURIComponent(masterM3u8Url)}`;

    // Proxied subtitle tracks
    const proxiedTracks = (sourcesJson.tracks || []).map((tr: any) => ({
      ...tr,
      file: `/api/player/subtitle?url=${encodeURIComponent(tr.file)}`,
      rawFile: tr.file,
    }));

    return res.json({
      ok: true,
      dataId,
      realId,
      embedUrl,
      masterM3u8Url,
      streamUrl: proxiedStreamUrl,
      tracks: proxiedTracks,
      intro: sourcesJson.intro || null,
      outro: sourcesJson.outro || null,
      server: sourcesJson.server || null,
    });
  } catch (err: any) {
    console.error('Error resolving stream:', err);
    return res.status(500).json({
      ok: false,
      error: err.message || 'Failed to resolve episode stream',
    });
  }
});

// -------------------------------------------------------------
// 2B. API: ani.pm Official Partner API Resolver (/api/anipm/resolve)
//     (Metadata & official embed URL resolution only — never extracts streams)
// -------------------------------------------------------------
const ANIPM_API_BASE = 'https://ani.pm/api/partner/v1';
const aniPmSeriesCache = new Map<number, { data: any; timestamp: number }>();
const aniPmLookupCache = new Map<string, { anilistId: number | null; malId?: number; title?: string; timestamp: number }>();
const ANIPM_SERIES_CACHE_TTL = 5 * 60 * 1000;
const ANIPM_LOOKUP_CACHE_TTL = 15 * 60 * 1000;

async function fetchAniPmJson(apiPath: string): Promise<any | null> {
  try {
    const res = await fetchBuffer(
      `${ANIPM_API_BASE}${apiPath}`,
      {
        Accept: 'application/json',
        Referer: 'https://ani.pm/developers',
        Origin: 'https://ani.pm',
      },
      8000
    );
    if (res.status !== 200) return null;
    return JSON.parse(res.data.toString('utf-8'));
  } catch {
    return null;
  }
}

function normalizeTitleForMatch(str: string): string {
  return String(str || '')
    .toLowerCase()
    .replace(/\((tv|dub|sub|uncensored|ona|ova|movie|special)\)/gi, ' ')
    .replace(/['’`":;!?.,\-–—/()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreAniPmCandidate(candidate: any, queries: string[], targetYear?: number): number {
  const cTitle = normalizeTitleForMatch(candidate.title || '');
  const cNative = normalizeTitleForMatch(candidate.nativeTitle || '');
  let best = 0;

  for (const rawQ of queries) {
    const q = normalizeTitleForMatch(rawQ);
    if (!q) continue;

    let score = 0;
    if (cTitle === q || cNative === q) {
      score = 100;
    } else if (cTitle.startsWith(q) || q.startsWith(cTitle)) {
      score = 80;
    } else {
      const qTokens = q.split(' ').filter((w) => w.length >= 2);
      const cTokens = new Set(cTitle.split(' ').filter(Boolean));
      if (qTokens.length > 0) {
        const matched = qTokens.filter((t) => cTokens.has(t)).length;
        const ratio = matched / Math.max(qTokens.length, cTokens.size);
        const recall = matched / qTokens.length;
        if (recall >= 0.75) {
          score = Math.round(50 + ratio * 28);
        }
      }
    }

    if (score > 0 && targetYear && candidate.year) {
      if (Number(candidate.year) === targetYear) score += 20;
      else if (Math.abs(Number(candidate.year) - targetYear) <= 1) score += 8;
      else score -= 10;
    }

    if (score > best) best = score;
  }

  return best;
}

async function getAniPmSeries(anilistId: number): Promise<any | null> {
  const cached = aniPmSeriesCache.get(anilistId);
  if (cached && Date.now() - cached.timestamp < ANIPM_SERIES_CACHE_TTL) {
    return cached.data;
  }
  const json = await fetchAniPmJson(`/series/${anilistId}`);
  const series = json?.data;
  if (!series || !series.anilistId) return null;
  aniPmSeriesCache.set(anilistId, { data: series, timestamp: Date.now() });
  return series;
}

app.get('/api/anipm/resolve', async (req: Request, res: Response) => {
  const rawAnilist = String(req.query.anilistId || '').trim();
  const rawMal = String(req.query.malId || '').trim();
  const rawTitle = String(req.query.title || '').trim();
  const rawAlternative = String(req.query.alternative || '').trim();
  const rawYear = String(req.query.year || '').trim();
  const episodeNumber = Math.max(1, parseInt(String(req.query.episode || '1'), 10) || 1);
  const requestedLang = String(req.query.lang || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub';

  const anilistIdNum = /^\d+$/.test(rawAnilist) && Number(rawAnilist) > 0 ? Number(rawAnilist) : 0;
  const malIdNum = /^\d+$/.test(rawMal) && Number(rawMal) > 0 ? Number(rawMal) : 0;
  const targetYear = /^\d{4}$/.test(rawYear) ? Number(rawYear) : undefined;

  try {
    let resolvedAnilistId = anilistIdNum || 0;
    let seriesData: any | null = null;

    // 1. Direct AniList ID lookup
    if (resolvedAnilistId > 0) {
      seriesData = await getAniPmSeries(resolvedAnilistId);
    }

    // 2. MAL ID lookup via official /api/partner/v1/lookup
    if (!seriesData && malIdNum > 0) {
      const cacheKey = `mal:${malIdNum}`;
      const cachedMap = aniPmLookupCache.get(cacheKey);
      if (cachedMap && Date.now() - cachedMap.timestamp < ANIPM_LOOKUP_CACHE_TTL) {
        resolvedAnilistId = cachedMap.anilistId || 0;
      } else {
        const lookupJson = await fetchAniPmJson(`/lookup?mal=${malIdNum}`);
        const hit = Array.isArray(lookupJson?.data)
          ? lookupJson.data.find((d: any) => d?.available && d?.anilistId)
          : null;
        resolvedAnilistId = hit?.anilistId ? Number(hit.anilistId) : 0;
        aniPmLookupCache.set(cacheKey, {
          anilistId: resolvedAnilistId || null,
          malId: malIdNum,
          title: hit?.title,
          timestamp: Date.now(),
        });
      }

      if (resolvedAnilistId > 0) {
        seriesData = await getAniPmSeries(resolvedAnilistId);
      }
    }

    // 3. Title search fallback via official /api/partner/v1/titles
    if (!seriesData && (rawTitle || rawAlternative)) {
      const queryCandidates = [rawTitle, rawAlternative]
        .map((s) => s.replace(/\((TV|Dub|Sub|Uncensored)\)/gi, '').trim())
        .filter((s, idx, arr) => s.length >= 2 && arr.indexOf(s) === idx);

      const titleCacheKey = `title:${normalizeTitleForMatch(queryCandidates[0] || '')}:${targetYear || ''}`;
      const cachedTitleMap = aniPmLookupCache.get(titleCacheKey);

      if (cachedTitleMap && Date.now() - cachedTitleMap.timestamp < ANIPM_LOOKUP_CACHE_TTL) {
        resolvedAnilistId = cachedTitleMap.anilistId || 0;
      } else {
        let bestCandidate: any = null;
        let bestScore = 0;

        for (const q of queryCandidates) {
          const searchJson = await fetchAniPmJson(`/titles?q=${encodeURIComponent(q)}&limit=12`);
          const items = Array.isArray(searchJson?.data) ? searchJson.data : [];
          for (const cand of items) {
            const score = scoreAniPmCandidate(cand, queryCandidates, targetYear);
            if (score > bestScore) {
              bestScore = score;
              bestCandidate = cand;
            }
          }
          if (bestScore >= 90) break;
        }

        if (bestCandidate?.anilistId && bestScore >= 55) {
          resolvedAnilistId = Number(bestCandidate.anilistId);
        } else {
          resolvedAnilistId = 0;
        }

        aniPmLookupCache.set(titleCacheKey, {
          anilistId: resolvedAnilistId || null,
          malId: bestCandidate?.malId ? Number(bestCandidate.malId) : undefined,
          title: bestCandidate?.title,
          timestamp: Date.now(),
        });
      }

      if (resolvedAnilistId > 0) {
        seriesData = await getAniPmSeries(resolvedAnilistId);
      }
    }

    if (!seriesData) {
      return res.json({
        ok: true,
        available: false,
        reason: 'This anime title could not be matched in the ani.pm catalogue.',
        episodeNumber,
        subAvailable: false,
        dubAvailable: false,
      });
    }

    const epList = Array.isArray(seriesData.episodeList) ? seriesData.episodeList : [];
    const epEntry = epList.find((ep: any) => Number(ep.number) === episodeNumber);

    if (!epEntry) {
      return res.json({
        ok: true,
        available: false,
        reason: `Episode ${episodeNumber} is not currently available on ani.pm for "${seriesData.title}".`,
        anilistId: seriesData.anilistId,
        malId: seriesData.malId,
        title: seriesData.title,
        episodeNumber,
        totalEpisodes: seriesData.episodes?.total || epList.length || 0,
        subAvailable: false,
        dubAvailable: false,
      });
    }

    const subAvailable = Boolean(epEntry.available?.sub || epEntry.embed?.sub);
    const dubAvailable = Boolean(epEntry.available?.dub || epEntry.embed?.dub);

    if (!subAvailable && !dubAvailable) {
      return res.json({
        ok: true,
        available: false,
        reason: `Neither SUB nor DUB streams are available for Episode ${episodeNumber} on ani.pm.`,
        anilistId: seriesData.anilistId,
        malId: seriesData.malId,
        title: seriesData.title,
        episodeNumber,
        totalEpisodes: seriesData.episodes?.total || epList.length || 0,
        subAvailable: false,
        dubAvailable: false,
      });
    }

    const effectiveLang =
      requestedLang === 'dub'
        ? dubAvailable
          ? 'dub'
          : 'sub'
        : subAvailable
          ? 'sub'
          : 'dub';

    return res.json({
      ok: true,
      available: true,
      anilistId: seriesData.anilistId,
      malId: seriesData.malId,
      title: seriesData.title,
      episodeNumber,
      episodeTitle: epEntry.title || null,
      totalEpisodes: seriesData.episodes?.total || epList.length || 0,
      subAvailable,
      dubAvailable,
      effectiveLang,
      embedUrls: {
        sub: epEntry.embed?.sub || (subAvailable ? `https://ani.pm/embed/ani/${seriesData.anilistId}/${episodeNumber}/sub` : undefined),
        dub: epEntry.embed?.dub || (dubAvailable ? `https://ani.pm/embed/ani/${seriesData.anilistId}/${episodeNumber}/dub` : undefined),
      },
    });
  } catch (err: any) {
    console.error('ani.pm resolve error:', err?.message || err);
    return res.status(502).json({
      ok: false,
      available: false,
      error: err?.message || 'Failed to query ani.pm Partner API',
    });
  }
});

// -------------------------------------------------------------
// 2B-2. API: ani.pm Direct HTML5 HLS Stream Resolver (/api/anipm/stream)
//       (Uses beta.cno.to HTTP/2 HLS catalog + beamcube.top fMP4 & VTT subtitles)
// -------------------------------------------------------------
interface CnoLibraryEntry {
  id: number;
  malId?: number;
  title?: string;
  folder: string;
  eps: number[];
  audio: string[];
  subs: string[];
}

interface CnoLibraryIndex {
  byAnilistId: Map<number, CnoLibraryEntry>;
  byMalId: Map<number, CnoLibraryEntry>;
}

const CNO_LIBRARY_CACHE_TTL = 30 * 60 * 1000;
let cnoLibraryCache: { index: CnoLibraryIndex; timestamp: number } | null = null;
let cnoLibraryInFlight: Promise<CnoLibraryIndex> | null = null;

async function getCnoLibraryIndex(): Promise<CnoLibraryIndex> {
  if (cnoLibraryCache && Date.now() - cnoLibraryCache.timestamp < CNO_LIBRARY_CACHE_TTL) {
    return cnoLibraryCache.index;
  }
  if (cnoLibraryInFlight) {
    return cnoLibraryInFlight;
  }

  cnoLibraryInFlight = (async () => {
    try {
      const res = await fetchBuffer(
        'https://beta.cno.to/library.json',
        {
          Accept: 'application/json',
          Referer: 'https://beta.cno.to/',
          Origin: 'https://beta.cno.to',
        },
        15000
      );
      if (res.status !== 200) {
        throw new Error(`beta.cno.to library returned HTTP ${res.status}`);
      }
      const parsed = JSON.parse(res.data.toString('utf-8'));
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.titles)
          ? parsed.titles
          : [];
      const byAnilistId = new Map<number, CnoLibraryEntry>();
      const byMalId = new Map<number, CnoLibraryEntry>();

      for (const item of list) {
        const id = Number(item?.id || 0);
        const malId = Number(item?.mal || 0);
        const lib = item?.lib;
        if (id > 0 && lib?.folder) {
          const entry: CnoLibraryEntry = {
            id,
            malId: malId > 0 ? malId : undefined,
            title: item?.title ? String(item.title) : undefined,
            folder: String(lib.folder),
            eps: Array.isArray(lib.eps) ? lib.eps.map((n: any) => Number(n)) : [],
            audio: Array.isArray(lib.audio) ? lib.audio.map((s: any) => String(s).toLowerCase()) : [],
            subs: Array.isArray(lib.subs) ? lib.subs.map((s: any) => String(s).toLowerCase()) : [],
          };
          byAnilistId.set(id, entry);
          if (malId > 0 && !byMalId.has(malId)) {
            byMalId.set(malId, entry);
          }
        }
      }

      const index: CnoLibraryIndex = { byAnilistId, byMalId };
      cnoLibraryCache = { index, timestamp: Date.now() };
      return index;
    } finally {
      cnoLibraryInFlight = null;
    }
  })();

  return cnoLibraryInFlight;
}

function parseHlsAttrLine(line: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([A-Z0-9-]+)=("([^"]*)"|([^,]*))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(line)) !== null) {
    attrs[match[1]] = match[3] !== undefined ? match[3] : match[4];
  }
  return attrs;
}

app.get('/api/anipm/stream', async (req: Request, res: Response) => {
  const rawAnilist = String(req.query.anilistId || '').trim();
  const rawMal = String(req.query.malId || '').trim();
  const rawTitle = String(req.query.title || '').trim();
  const rawAlternative = String(req.query.alternative || '').trim();
  const rawYear = String(req.query.year || '').trim();
  const episodeNumber = Math.max(1, parseInt(String(req.query.episode || '1'), 10) || 1);

  const anilistIdNum = /^\d+$/.test(rawAnilist) && Number(rawAnilist) > 0 ? Number(rawAnilist) : 0;
  const malIdNum = /^\d+$/.test(rawMal) && Number(rawMal) > 0 ? Number(rawMal) : 0;
  const targetYear = /^\d{4}$/.test(rawYear) ? Number(rawYear) : undefined;

  try {
    const libIndex = await getCnoLibraryIndex();
    let libEntry: CnoLibraryEntry | undefined =
      (anilistIdNum > 0 ? libIndex.byAnilistId.get(anilistIdNum) : undefined) ||
      (malIdNum > 0 ? libIndex.byMalId.get(malIdNum) : undefined);

    let resolvedAnilistId = libEntry?.id || anilistIdNum || 0;
    let resolvedTitle = libEntry?.title || rawTitle;

    // 1. Resolve canonical AniList ID via Partner/mapping fallback if not matched directly in library index
    if (!libEntry) {
      const mapped = await resolveAnilistIdForReAnime({
        anilistId: anilistIdNum || undefined,
        malId: malIdNum || undefined,
        title: rawTitle || undefined,
        alternative: rawAlternative || undefined,
        targetYear,
      });
      resolvedAnilistId = mapped.anilistId;
      resolvedTitle = mapped.title || resolvedTitle;
      if (resolvedAnilistId > 0) {
        libEntry = libIndex.byAnilistId.get(resolvedAnilistId);
      }
    }

    if (!resolvedAnilistId) {
      return res.json({
        ok: true,
        available: false,
        episodeNumber,
        subAvailable: false,
        dubAvailable: false,
        tracks: [],
        reason: 'Could not map this anime title to an AniList ID for ani.pm Custom Player.',
      });
    }

    // 2. Verify series entry in beta.cno.to library index
    if (!libEntry) {
      return res.json({
        ok: true,
        available: false,
        anilistId: resolvedAnilistId,
        title: resolvedTitle || rawTitle,
        episodeNumber,
        subAvailable: false,
        dubAvailable: false,
        tracks: [],
        reason: `No Direct HLS mirror is indexed on ani.pm for AniList #${resolvedAnilistId}.`,
      });
    }

    if (libEntry.eps.length > 0 && !libEntry.eps.includes(episodeNumber)) {
      return res.json({
        ok: true,
        available: false,
        anilistId: resolvedAnilistId,
        title: resolvedTitle || rawTitle,
        episodeNumber,
        subAvailable: false,
        dubAvailable: false,
        tracks: [],
        reason: `Episode ${episodeNumber} is not yet indexed in ani.pm Custom Player.`,
      });
    }

    // 3. Fetch master.m3u8 over HTTP/2
    const epTag = `E${String(episodeNumber).padStart(4, '0')}`;
    const masterM3u8Url = `https://beta.cno.to/hls/${libEntry.folder}/${epTag}/master.m3u8`;
    const masterRes = await fetchBuffer(
      masterM3u8Url,
      {
        Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, */*',
        Referer: 'https://beta.cno.to/',
        Origin: 'https://beta.cno.to',
      },
      10000
    );

    if (masterRes.status !== 200) {
      return res.json({
        ok: true,
        available: false,
        anilistId: resolvedAnilistId,
        title: resolvedTitle || rawTitle,
        episodeNumber,
        subAvailable: false,
        dubAvailable: false,
        tracks: [],
        reason: `ani.pm Direct HLS manifest returned HTTP ${masterRes.status} for Episode ${episodeNumber}.`,
      });
    }

    const masterText = masterRes.data.toString('utf-8');
    if (!masterText.trimStart().startsWith('#EXTM3U')) {
      return res.json({
        ok: true,
        available: false,
        anilistId: resolvedAnilistId,
        title: resolvedTitle || rawTitle,
        episodeNumber,
        subAvailable: false,
        dubAvailable: false,
        tracks: [],
        reason: 'ani.pm Direct HLS returned an invalid playlist manifest.',
      });
    }

    // 4. Parse audio tracks & subtitle playlists from master.m3u8
    let subAvailable = libEntry.audio.some((a) => a === 'jpn' || a === 'ja' || a === 'sub');
    let dubAvailable = libEntry.audio.some((a) => a === 'eng' || a === 'en' || a === 'dub');

    const subtitlePlaylistEntries: Array<{
      label: string;
      lang: string;
      playlistUrl: string;
      isForced: boolean;
      isFullEnglish: boolean;
    }> = [];

    for (const rawLine of masterText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith('#EXT-X-MEDIA:')) continue;
      const attrs = parseHlsAttrLine(line.slice('#EXT-X-MEDIA:'.length));
      const mediaType = (attrs.TYPE || '').toUpperCase();

      if (mediaType === 'AUDIO') {
        const lang = (attrs.LANGUAGE || '').toLowerCase();
        const name = (attrs.NAME || '').toLowerCase();
        if (lang === 'en' || lang === 'eng' || /english|\bdub\b/.test(name)) {
          dubAvailable = true;
        } else if (lang === 'ja' || lang === 'jpn' || /japanese|native|orig/.test(name)) {
          subAvailable = true;
        }
      } else if (mediaType === 'SUBTITLES' && attrs.URI) {
        try {
          const playlistUrl = new URL(attrs.URI, masterM3u8Url).toString();
          const label = attrs.NAME || attrs.LANGUAGE || 'Subtitles';
          const lang = (attrs.LANGUAGE || '').toLowerCase();
          const isForced =
            (attrs.FORCED || '').toUpperCase() === 'YES' ||
            /forced|signs|songs/i.test(label) ||
            attrs.URI.toLowerCase().includes('forced');
          const isFullEnglish =
            !isForced && (lang === 'en' || lang === 'eng' || /\benglish\b/i.test(label));

          subtitlePlaylistEntries.push({
            label,
            lang,
            playlistUrl,
            isForced,
            isFullEnglish,
          });
        } catch {
          // Ignore malformed URI
        }
      }
    }

    if (!subAvailable && !dubAvailable) {
      subAvailable = true;
    }

    // 5. Resolve raw VTT URLs from each subtitle HLS playlist in parallel
    const resolvedSubTracksRaw = await Promise.all(
      subtitlePlaylistEntries.map(async (entry) => {
        try {
          const subM3u8Res = await fetchBuffer(
            entry.playlistUrl,
            {
              Accept: '*/*',
              Referer: 'https://beta.cno.to/',
              Origin: 'https://beta.cno.to',
            },
            7000
          );
          if (subM3u8Res.status !== 200) return null;
          const body = subM3u8Res.data.toString('utf-8');
          const vttLine = body
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find((l) => l.length > 0 && !l.startsWith('#'));
          if (!vttLine) return null;
          const rawVttUrl = new URL(vttLine, entry.playlistUrl).toString();
          return {
            file: `/api/player/subtitle?url=${encodeURIComponent(rawVttUrl)}&ref=${encodeURIComponent('https://beta.cno.to/')}`,
            label: entry.label,
            kind: 'subtitles',
            isFullEnglish: entry.isFullEnglish,
            isForced: entry.isForced,
          };
        } catch {
          return null;
        }
      })
    );

    const seenLabels = new Set<string>();
    let assignedDefault = false;
    const validTracks = resolvedSubTracksRaw
      .filter((t): t is NonNullable<typeof t> => Boolean(t))
      .sort((a, b) => Number(b.isFullEnglish) - Number(a.isFullEnglish) || Number(a.isForced) - Number(b.isForced))
      .filter((t) => {
        if (seenLabels.has(t.label)) return false;
        seenLabels.add(t.label);
        return true;
      })
      .map((t) => {
        let isDefault = false;
        if (!assignedDefault && t.isFullEnglish) {
          isDefault = true;
          assignedDefault = true;
        }
        return {
          file: t.file,
          label: t.label,
          kind: t.kind,
          default: isDefault,
        };
      });

    if (!assignedDefault && validTracks.length > 0) {
      validTracks[0].default = true;
    }

    const streamUrl = buildHlsProxyUrl(masterM3u8Url, {
      ref: 'https://beta.cno.to/',
    });

    return res.json({
      ok: true,
      available: true,
      anilistId: resolvedAnilistId,
      title: resolvedTitle || rawTitle,
      episodeNumber,
      masterM3u8Url,
      streamUrl,
      tracks: validTracks,
      subAvailable,
      dubAvailable,
      intro: null,
      outro: null,
    });
  } catch (err: any) {
    console.error('ani.pm direct stream error:', err?.message || err);
    return res.status(502).json({
      ok: false,
      available: false,
      error: err?.message || 'Failed to resolve ani.pm Direct HLS stream',
    });
  }
});

// -------------------------------------------------------------
// 2C. Helper: AniList ID Resolver for ani.pm Custom Player
// -------------------------------------------------------------
const reanimeIdCache = new Map<string, { anilistId: number | null; malId?: number; title?: string; timestamp: number }>();
const REANIME_ID_CACHE_TTL = 15 * 60 * 1000;

async function resolveAnilistIdForReAnime(params: {
  anilistId?: number;
  malId?: number;
  title?: string;
  alternative?: string;
  targetYear?: number;
}): Promise<{ anilistId: number; malId?: number; title?: string }> {
  if (params.anilistId && params.anilistId > 0) {
    return { anilistId: params.anilistId, malId: params.malId, title: params.title };
  }

  // 1. Cross-map via MAL ID (api.ani.zip -> ani.pm /lookup fallback)
  if (params.malId && params.malId > 0) {
    const malKey = `mal:${params.malId}`;
    const cached = reanimeIdCache.get(malKey);
    if (cached && Date.now() - cached.timestamp < REANIME_ID_CACHE_TTL) {
      return { anilistId: cached.anilistId || 0, malId: params.malId, title: cached.title };
    }

    let mappedAnilistId = 0;
    let mappedTitle = params.title;

    // 1a. Try api.ani.zip/mappings?mal_id=
    try {
      const zipRes = await fetchBuffer(
        `https://api.ani.zip/mappings?mal_id=${params.malId}`,
        { Accept: 'application/json', Referer: 'https://api.ani.zip/' },
        6000
      );
      if (zipRes.status === 200) {
        const zipJson = JSON.parse(zipRes.data.toString('utf-8'));
        const candidateId = Number(zipJson?.mappings?.anilist_id || 0);
        if (candidateId > 0) {
          mappedAnilistId = candidateId;
          mappedTitle = zipJson?.titles?.en || zipJson?.titles?.['x-jat'] || mappedTitle;
        }
      }
    } catch {
      // Fall through to ani.pm lookup
    }

    // 1b. Fallback to ani.pm /lookup?mal=
    if (!mappedAnilistId) {
      const lookupJson = await fetchAniPmJson(`/lookup?mal=${params.malId}`);
      const hit = Array.isArray(lookupJson?.data)
        ? lookupJson.data.find((d: any) => d?.anilistId)
        : null;
      if (hit?.anilistId) {
        mappedAnilistId = Number(hit.anilistId);
        mappedTitle = hit.title || mappedTitle;
      }
    }

    reanimeIdCache.set(malKey, {
      anilistId: mappedAnilistId || null,
      malId: params.malId,
      title: mappedTitle,
      timestamp: Date.now(),
    });

    if (mappedAnilistId > 0) {
      return { anilistId: mappedAnilistId, malId: params.malId, title: mappedTitle };
    }
  }

  // 2. Title fallback via ani.pm /titles (reanime.to/api/search returns 404)
  if (params.title || params.alternative) {
    const queryCandidates = [params.title || '', params.alternative || '']
      .map((s) => s.replace(/\((TV|Dub|Sub|Uncensored)\)/gi, '').trim())
      .filter((s, idx, arr) => s.length >= 2 && arr.indexOf(s) === idx);

    if (queryCandidates.length > 0) {
      const titleKey = `title:${normalizeTitleForMatch(queryCandidates[0])}:${params.targetYear || ''}`;
      const cachedTitle = reanimeIdCache.get(titleKey);
      if (cachedTitle && Date.now() - cachedTitle.timestamp < REANIME_ID_CACHE_TTL) {
        return { anilistId: cachedTitle.anilistId || 0, malId: cachedTitle.malId, title: cachedTitle.title };
      }

      let bestCandidate: any = null;
      let bestScore = 0;

      for (const q of queryCandidates) {
        const searchJson = await fetchAniPmJson(`/titles?q=${encodeURIComponent(q)}&limit=12`);
        const items = Array.isArray(searchJson?.data) ? searchJson.data : [];
        for (const cand of items) {
          const score = scoreAniPmCandidate(cand, queryCandidates, params.targetYear);
          if (score > bestScore) {
            bestScore = score;
            bestCandidate = cand;
          }
        }
        if (bestScore >= 90) break;
      }

      const resolvedId = bestCandidate?.anilistId && bestScore >= 55 ? Number(bestCandidate.anilistId) : 0;
      reanimeIdCache.set(titleKey, {
        anilistId: resolvedId || null,
        malId: bestCandidate?.malId ? Number(bestCandidate.malId) : undefined,
        title: bestCandidate?.title,
        timestamp: Date.now(),
      });

      return {
        anilistId: resolvedId,
        malId: bestCandidate?.malId ? Number(bestCandidate.malId) : params.malId,
        title: bestCandidate?.title || params.title,
      };
    }
  }

  return { anilistId: 0, malId: params.malId, title: params.title };
}

// -------------------------------------------------------------
// 2D. API: ReAnime Official Resolver (/api/reanime/resolve & /api/reanime/stream)
// -------------------------------------------------------------
const REANIME_API_BASE = 'https://reanime.to';
const REANIME_FALLBACK_BASE = 'https://reanime.cz';
const reanimeFlixCache = new Map<string, { servers: any[]; timestamp: number }>();
const REANIME_FLIX_CACHE_TTL = 10 * 60 * 1000;

interface ReAnimeNormalizedServer {
  serverName: string;
  subUrl?: string;
  dubUrl?: string;
  hardsub: boolean;
  softsub: boolean;
}

function normalizeReAnimeServers(rawServers: any[]): ReAnimeNormalizedServer[] {
  const byName = new Map<string, ReAnimeNormalizedServer>();
  for (const s of rawServers) {
    if (!s || typeof s !== 'object') continue;
    const rawName = String(s.serverName || 'Mirror').trim();
    const rawLink = String(s.dataLink || '').trim();
    if (!rawLink) continue;
    try {
      assertSafeExternalUrl(rawLink, ['flixcloud.cc']);
    } catch {
      continue;
    }
    const dataType = String(s.dataType || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub';
    let entry = byName.get(rawName);
    if (!entry) {
      entry = {
        serverName: rawName,
        hardsub: Boolean(s.hardsub),
        softsub: Boolean(s.softsub),
      };
      byName.set(rawName, entry);
    }
    if (dataType === 'dub') {
      entry.dubUrl = rawLink;
    } else {
      entry.subUrl = rawLink;
      entry.hardsub = entry.hardsub || Boolean(s.hardsub);
      entry.softsub = entry.softsub || Boolean(s.softsub);
    }
  }
  // Prefer HD-2 then HD-1 then H-SUB (or preserve discovery order after HD-2/HD-1)
  const rank = (name: string) => {
    const n = name.toUpperCase();
    if (n === 'HD-2') return 0;
    if (n === 'HD-1') return 1;
    if (n === 'H-SUB') return 2;
    return 3;
  };
  return Array.from(byName.values()).sort((a, b) => rank(a.serverName) - rank(b.serverName));
}

async function fetchReAnimeFlixServers(resolvedAnilistId: number, episodeNumber: number): Promise<any[]> {
  const cacheKey = `${resolvedAnilistId}:${episodeNumber}`;
  const cached = reanimeFlixCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < REANIME_FLIX_CACHE_TTL) {
    return cached.servers;
  }

  for (const base of [REANIME_API_BASE, REANIME_FALLBACK_BASE]) {
    try {
      const apiRes = await fetchBuffer(
        `${base}/api/flix/${resolvedAnilistId}/${episodeNumber}`,
        {
          Accept: 'application/json',
          Referer: `${base}/`,
          Origin: base,
        },
        7000
      );
      if (apiRes.status === 200) {
        const json = JSON.parse(apiRes.data.toString('utf-8'));
        const list = Array.isArray(json?.servers) ? json.servers : [];
        if (list.length > 0) {
          reanimeFlixCache.set(cacheKey, { servers: list, timestamp: Date.now() });
          return list;
        }
      }
    } catch {
      // Try fallback host
    }
  }
  return [];
}

app.get('/api/reanime/resolve', async (req: Request, res: Response) => {
  const episodeNumber = Math.max(1, Number(req.query.episode || 1));
  const preferredLang = String(req.query.lang || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub';
  const anilistIdNum = Number(req.query.anilistId || 0) || undefined;
  const malIdNum = Number(req.query.malId || 0) || undefined;
  const rawTitle = String(req.query.title || '').trim();
  const rawAlternative = String(req.query.alternative || '').trim();
  const targetYear = Number(req.query.year || 0) || undefined;

  try {
    const mapped = await resolveAnilistIdForReAnime({
      anilistId: anilistIdNum,
      malId: malIdNum,
      title: rawTitle || undefined,
      alternative: rawAlternative || undefined,
      targetYear,
    });

    if (!mapped.anilistId) {
      return res.json({
        ok: true,
        available: false,
        episodeNumber,
        servers: [],
        subAvailable: false,
        dubAvailable: false,
        reason: 'Could not map this anime series to an AniList ID for ReAnime.',
      });
    }

    const rawServers = await fetchReAnimeFlixServers(mapped.anilistId, episodeNumber);
    const servers = normalizeReAnimeServers(rawServers);

    if (servers.length === 0) {
      return res.json({
        ok: true,
        available: false,
        anilistId: mapped.anilistId,
        title: mapped.title || rawTitle,
        episodeNumber,
        servers: [],
        subAvailable: false,
        dubAvailable: false,
        reason: `Episode ${episodeNumber} has no ReAnime servers available yet.`,
      });
    }

    const subAvailable = servers.some((s) => Boolean(s.subUrl));
    const dubAvailable = servers.some((s) => Boolean(s.dubUrl));
    const effectiveLang: 'sub' | 'dub' =
      preferredLang === 'dub' && dubAvailable ? 'dub' : subAvailable ? 'sub' : 'dub';

    const preferredMirror =
      servers.find((s) => (effectiveLang === 'dub' ? Boolean(s.dubUrl) : Boolean(s.subUrl))) ||
      servers[0];

    return res.json({
      ok: true,
      available: true,
      anilistId: mapped.anilistId,
      title: mapped.title || rawTitle,
      episodeNumber,
      servers,
      subAvailable,
      dubAvailable,
      effectiveLang,
      selectedServer: preferredMirror.serverName,
    });
  } catch (err: any) {
    return res.status(502).json({
      ok: false,
      available: false,
      episodeNumber,
      servers: [],
      subAvailable: false,
      dubAvailable: false,
      error: err?.message || 'Failed to resolve ReAnime episode',
    });
  }
});

function sha256hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf-8').digest('hex');
}

function extractFlixcloudSsrObject(html: string): any | null {
  const match = html.match(/data:\s*(\[null,null,\{[\s\S]*?\}\])\s*,\s*form:/);
  if (!match) return null;
  try {
    const arr = vm.runInNewContext(`(${match[1]})`, Object.create(null), { timeout: 100 });
    return arr?.[2]?.data || null;
  } catch {
    return null;
  }
}

function deriveFlixcloudFieldNames(seed: string) {
  let e = seed;
  for (let a = 0; a < 3; a++) {
    e = sha256hex(e + String(a));
  }
  let r = e;
  for (let a = 0; a < 3; a++) {
    r = sha256hex(r + String(a));
  }
  return {
    videoField: `vf_${e.substring(0, 8)}`,
    keyField: `kf_${e.substring(8, 16)}`,
    ivField: `ivf_${e.substring(16, 24)}`,
    containerName: `cd_${e.substring(24, 32)}`,
    arrayName: `ad_${e.substring(32, 40)}`,
    objectName: `od_${e.substring(40, 48)}`,
    tokenField: `${e.substring(48, 64)}_${e.substring(56, 64)}`,
    keyFrag2Field: `${r.substring(0, 16)}_${r.substring(16, 24)}`,
  };
}

async function decryptFlixcloudPayload(
  targetEmbedUrl: string
): Promise<
  | { ok: false; status?: number; reason: string }
  | {
      ok: true;
      ssrData: any;
      validatedMaster: URL;
      pkBase64: string;
      fallbackHost?: string;
      vpfx?: string;
      streamUrl: string;
    }
> {
  const htmlRes = await fetchBuffer(
    targetEmbedUrl,
    {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      Referer: `${REANIME_API_BASE}/`,
      Origin: REANIME_API_BASE,
    },
    12000
  );

  if (htmlRes.status !== 200) {
    return { ok: false, status: htmlRes.status, reason: `FlixCloud embed returned HTTP ${htmlRes.status}.` };
  }

  const ssrData = extractFlixcloudSsrObject(htmlRes.data.toString('utf-8'));
  if (!ssrData || !ssrData.obfuscated_crypto_data || !ssrData.obfuscation_seed || !ssrData.w_payload) {
    return {
      ok: false,
      reason: 'Stream metadata was unavailable on this mirror. Try another mirror.',
    };
  }

  const seed = String(ssrData.obfuscation_seed);
  const fields = deriveFlixcloudFieldNames(seed);
  const container = ssrData.obfuscated_crypto_data[fields.containerName];
  const obj = container?.[fields.arrayName]?.[0]?.[fields.objectName];
  const frag1B64 = obj?.[fields.keyField];
  const ivB64 = obj?.[fields.ivField];
  const frag2B64 = ssrData[fields.keyFrag2Field];
  const tokenRef = ssrData[fields.tokenField];

  if (!frag1B64 || !ivB64 || !frag2B64 || typeof tokenRef !== 'string' || !tokenRef) {
    throw new Error('Missing obfuscated decryption fields in FlixCloud response');
  }

  const tokenRes = await fetchBuffer(
    `https://flixcloud.cc/api/m3u8/${encodeURIComponent(tokenRef)}`,
    {
      Accept: 'application/json',
      Referer: targetEmbedUrl,
      Origin: 'https://flixcloud.cc',
    },
    10000
  );
  if (tokenRes.status !== 200) {
    throw new Error(`FlixCloud token endpoint returned HTTP ${tokenRes.status}`);
  }
  const tokenJson = JSON.parse(tokenRes.data.toString('utf-8'));
  const vidKey = sha256hex(`${tokenRef}vid`).substring(0, 10);
  const frag3Key = sha256hex(`${tokenRef}key`).substring(0, 10);
  const encVidB64 = tokenJson?.[vidKey];
  const frag3B64 = tokenJson?.[frag3Key];

  if (!encVidB64 || !frag3B64) {
    throw new Error('Incomplete FlixCloud token payload');
  }

  const frag1 = Buffer.from(frag1B64, 'base64');
  const frag2 = Buffer.from(frag2B64, 'base64');
  const frag3 = Buffer.from(frag3B64, 'base64');
  const iv = Buffer.from(ivB64, 'base64');
  const encVid = Buffer.from(encVidB64, 'base64');
  const wasmBuf = Buffer.from(String(ssrData.w_payload), 'base64');

  const { instance } = await WebAssembly.instantiate(wasmBuf, {});
  const exportsAny = instance.exports as any;
  const wasmMem = exportsAny.memory as WebAssembly.Memory;
  if (wasmMem.buffer.byteLength === 0) {
    wasmMem.grow(1);
  }
  const mem = new Uint8Array(wasmMem.buffer);
  const fragLen = frag1.length;
  const off1 = 1000;
  const off2 = off1 + fragLen;
  const off3 = off2 + fragLen;
  const offOut = off3 + fragLen;
  mem.set(frag1, off1);
  mem.set(frag2, off2);
  mem.set(frag3, off3);
  exportsAny._s(parseInt(seed.substring(0, 8), 16));
  exportsAny._r(off1, off2, off3, offOut, fragLen);

  const wasmOut = Buffer.from(mem.subarray(offOut, offOut + fragLen));
  const pkPtr = exportsAny._c();
  const pkBytes = Buffer.from(mem.subarray(pkPtr, pkPtr + 32));
  const pkBase64 = pkBytes.toString('base64');

  const pbkdf = crypto.pbkdf2Sync(wasmOut, Buffer.from(seed, 'utf-8'), 1000, 32, 'sha256');
  const xored = Buffer.from(pbkdf);
  for (let w = 0; w < 32; w++) {
    xored[w] ^= seed.charCodeAt(w % seed.length);
  }
  const aesKey = crypto.createHash('sha256').update(xored).digest();
  const decipher = crypto.createDecipheriv('aes-256-cbc', aesKey, iv);
  const decryptedMasterUrl = Buffer.concat([decipher.update(encVid), decipher.final()]).toString('utf-8').trim();
  const validatedMaster = assertSafeExternalUrl(decryptedMasterUrl);

  const fallbackHost = sanitizeFlixFallbackHost(String(ssrData.subtitle_fallback_host || ''));
  const pathVersionMatch = validatedMaster.pathname.match(/^\/(_v\d+)\//i);
  const vpfx = sanitizeFlixVersionPrefix(pathVersionMatch ? pathVersionMatch[1] : undefined);

  const streamUrl = buildHlsProxyUrl(validatedMaster.toString(), {
    ref: 'https://flixcloud.cc/',
    pk: pkBase64,
    flix: '1',
    fb: fallbackHost,
    vpfx,
  });

  return {
    ok: true,
    ssrData,
    validatedMaster,
    pkBase64,
    fallbackHost,
    vpfx,
    streamUrl,
  };
}

async function probeFlixcloudStreamReachable(
  masterUrl: string,
  pkBase64: string,
  fbHost?: string,
  vpfx?: string
): Promise<boolean> {
  try {
    const flixHeaders = {
      Referer: 'https://flixcloud.cc/',
      Origin: 'https://flixcloud.cc',
    };
    const masterRes = await fetchBufferWithFlixFallback(masterUrl, flixHeaders, 5000, fbHost, vpfx);
    if (masterRes.status < 200 || masterRes.status >= 400) return false;
    const masterText = decodeFlixcloudPlaylist(masterRes.data, pkBase64);
    const variantRel = masterText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith('#'));
    if (!variantRel) return false;
    const variantUrl = new URL(variantRel, masterRes.usedUrl).toString();
    assertSafeExternalUrl(variantUrl);

    const varRes = await fetchBufferWithFlixFallback(variantUrl, flixHeaders, 5000, fbHost, vpfx);
    if (varRes.status < 200 || varRes.status >= 400) return false;
    const varText = decodeFlixcloudPlaylist(varRes.data, pkBase64);
    const segRel = varText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith('#'));
    if (!segRel) return false;
    const segUrl = new URL(segRel, varRes.usedUrl).toString();
    assertSafeExternalUrl(segUrl);

    const segRes = await fetchBufferWithFlixFallback(segUrl, flixHeaders, 5000, fbHost, vpfx);
    return segRes.status >= 200 && segRes.status < 400 && segRes.data.length > 64;
  } catch {
    return false;
  }
}

app.get('/api/reanime/stream', async (req: Request, res: Response) => {
  const rawEmbedUrl = String(req.query.embedUrl || '').trim();
  const episodeNumber = Math.max(1, Number(req.query.episode || 1));
  const preferredLang = String(req.query.lang || 'sub').toLowerCase() === 'dub' ? 'dub' : 'sub';
  const requestedServer = String(req.query.server || '').trim();
  const anilistIdNum = Number(req.query.anilistId || 0) || undefined;
  const malIdNum = Number(req.query.malId || 0) || undefined;
  const rawTitle = String(req.query.title || '').trim();
  const rawAlternative = String(req.query.alternative || '').trim();
  const targetYear = Number(req.query.year || 0) || undefined;

  try {
    let resolvedAnilistId = anilistIdNum || 0;
    let resolvedTitle = rawTitle;
    let servers: ReAnimeNormalizedServer[] = [];
    let selectedServerName = requestedServer || 'HD-2';
    let subAvailable = true;
    let dubAvailable = false;
    const candidateMirrors: Array<{ serverName: string; embedUrl: string }> = [];

    if (rawEmbedUrl) {
      candidateMirrors.push({
        serverName: selectedServerName,
        embedUrl: assertSafeExternalUrl(rawEmbedUrl, ['flixcloud.cc']).toString(),
      });
    } else {
      const mapped = await resolveAnilistIdForReAnime({
        anilistId: anilistIdNum,
        malId: malIdNum,
        title: rawTitle || undefined,
        alternative: rawAlternative || undefined,
        targetYear,
      });
      resolvedAnilistId = mapped.anilistId;
      resolvedTitle = mapped.title || resolvedTitle;

      if (!resolvedAnilistId) {
        return res.json({
          ok: true,
          available: false,
          episodeNumber,
          tracks: [],
          subAvailable: false,
          dubAvailable: false,
          servers: [],
          reason: 'Could not map this anime series to an AniList ID for Server-2.',
        });
      }

      const rawServers = await fetchReAnimeFlixServers(resolvedAnilistId, episodeNumber);
      servers = normalizeReAnimeServers(rawServers);

      if (servers.length === 0) {
        return res.json({
          ok: true,
          available: false,
          anilistId: resolvedAnilistId,
          title: resolvedTitle,
          episodeNumber,
          tracks: [],
          subAvailable: false,
          dubAvailable: false,
          servers: [],
          reason: `Episode ${episodeNumber} has no Server-2 streams available.`,
        });
      }

      subAvailable = servers.some((s) => Boolean(s.subUrl));
      dubAvailable = servers.some((s) => Boolean(s.dubUrl));
      const lang: 'sub' | 'dub' =
        preferredLang === 'dub' && dubAvailable ? 'dub' : subAvailable ? 'sub' : 'dub';

      const requestedMatch = requestedServer
        ? servers.find((s) => s.serverName.toLowerCase() === requestedServer.toLowerCase())
        : undefined;
      const orderedServers = requestedMatch
        ? [requestedMatch, ...servers.filter((s) => s.serverName !== requestedMatch.serverName)]
        : servers;

      for (const srv of orderedServers) {
        const candidateLink = (lang === 'dub' ? srv.dubUrl || srv.subUrl : srv.subUrl || srv.dubUrl) || '';
        if (!candidateLink) continue;
        try {
          const embedUrlObj = assertSafeExternalUrl(candidateLink, ['flixcloud.cc']);
          embedUrlObj.searchParams.set('type', lang);
          candidateMirrors.push({
            serverName: srv.serverName,
            embedUrl: embedUrlObj.toString(),
          });
        } catch {
          // Ignore malformed mirror URL
        }
      }
      if (candidateMirrors.length > 0) {
        selectedServerName = candidateMirrors[0].serverName;
      }
    }

    let decrypted: Extract<Awaited<ReturnType<typeof decryptFlixcloudPayload>>, { ok: true }> | null = null;
    let lastFailureReason = 'Stream metadata was unavailable on this mirror.';
    let anyDecryptedButBlocked = false;

    for (const mirror of candidateMirrors) {
      try {
        const attempt = await decryptFlixcloudPayload(mirror.embedUrl);
        if (!attempt.ok) {
          lastFailureReason = attempt.reason;
          continue;
        }
        const segOk = await probeFlixcloudStreamReachable(
          attempt.validatedMaster.toString(),
          attempt.pkBase64,
          attempt.fallbackHost,
          attempt.vpfx
        );
        if (segOk) {
          decrypted = attempt;
          selectedServerName = mirror.serverName;
          break;
        }
        anyDecryptedButBlocked = true;
        lastFailureReason = 'Upstream segment CDN blocked direct proxy playback on Custom Player.';
      } catch (mirrorErr: any) {
        lastFailureReason = mirrorErr?.message || lastFailureReason;
      }
    }

    if (!decrypted) {
      return res.json({
        ok: true,
        available: false,
        useOriginalPlayer: anyDecryptedButBlocked,
        anilistId: resolvedAnilistId,
        title: resolvedTitle,
        episodeNumber,
        serverName: selectedServerName,
        servers,
        tracks: [],
        subAvailable,
        dubAvailable,
        reason: anyDecryptedButBlocked
          ? 'Custom Player stream segments are blocked by the upstream CDN. Use Original Player (O) or another server.'
          : lastFailureReason,
      });
    }

    const { ssrData, validatedMaster, fallbackHost, streamUrl } = decrypted;

    const rawSubs = Array.isArray(ssrData.subtitles) ? ssrData.subtitles : [];
    const tracks = rawSubs
      .map((sub: any) => {
        if (!sub?.url) return null;
        try {
          const validSub = assertSafeExternalUrl(String(sub.url));
          const subQs = new URLSearchParams();
          subQs.set('url', validSub.toString());
          subQs.set('ref', 'https://flixcloud.cc/');
          if (fallbackHost) subQs.set('fb', fallbackHost);
          return {
            file: `/api/player/subtitle?${subQs.toString()}`,
            label: String(sub.language || 'English'),
            kind: 'subtitles',
            default: Boolean(sub.default),
          };
        } catch {
          return null;
        }
      })
      .filter((t: any): t is NonNullable<typeof t> => Boolean(t));

    if (tracks.length > 0 && !tracks.some((t: any) => t.default)) {
      const eng = tracks.find((t: any) => /dialogue|english/i.test(t.label)) || tracks[0];
      eng.default = true;
    }

    // Parse intro/outro chapters
    let intro: { start: number; end: number } | null = null;
    let outro: { start: number; end: number } | null = null;
    if (ssrData.intro_chapter && typeof ssrData.intro_chapter.start === 'number' && typeof ssrData.intro_chapter.end === 'number') {
      intro = { start: ssrData.intro_chapter.start, end: ssrData.intro_chapter.end };
    }
    if (ssrData.outro_chapter && typeof ssrData.outro_chapter.start === 'number' && typeof ssrData.outro_chapter.end === 'number') {
      outro = { start: ssrData.outro_chapter.start, end: ssrData.outro_chapter.end };
    }
    if ((!intro || !outro) && Array.isArray(ssrData.chapters)) {
      for (const ch of ssrData.chapters) {
        if (typeof ch?.start !== 'number' || typeof ch?.end !== 'number') continue;
        const chTitle = String(ch.title || '').toLowerCase();
        if (!intro && /\b(intro|opening|op)\b/.test(chTitle) && ch.end > ch.start) {
          intro = { start: ch.start, end: ch.end };
        }
        if (!outro && /\b(outro|ending|ed|credits)\b/.test(chTitle) && ch.end > ch.start) {
          outro = { start: ch.start, end: ch.end };
        }
      }
    }

    return res.json({
      ok: true,
      available: true,
      anilistId: resolvedAnilistId,
      title: resolvedTitle || ssrData.video_title,
      episodeNumber,
      serverName: selectedServerName,
      servers,
      masterM3u8Url: validatedMaster.toString(),
      streamUrl,
      tracks,
      subAvailable,
      dubAvailable,
      intro,
      outro,
    });
  } catch (err: any) {
    console.error('ReAnime direct stream error:', err?.message || err);
    return res.status(502).json({
      ok: false,
      available: false,
      tracks: [],
      subAvailable: false,
      dubAvailable: false,
      servers: [],
      error: err?.message || 'Failed to resolve ReAnime direct HLS stream',
    });
  }
});


// -------------------------------------------------------------
// Subtitle VTT Proxy (/api/player/subtitle) — auto-converts ASS/SSA & SRT to WebVTT
// -------------------------------------------------------------
function assTimeToVtt(t: string): string {
  const m = t.trim().match(/^(\d+):(\d{2}):(\d{2})[.](\d{1,2})$/);
  if (!m) return '00:00:00.000';
  const hh = m[1].padStart(2, '0');
  const mm = m[2];
  const ss = m[3];
  const ms = m[4].padEnd(3, '0').slice(0, 3);
  return `${hh}:${mm}:${ss}.${ms}`;
}

function convertSubtitleToVtt(raw: string): string {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (trimmed.startsWith('WEBVTT')) return trimmed;

  // Detect ASS / SSA
  if (trimmed.includes('[Events]') || /^Dialogue:/m.test(trimmed)) {
    const lines = trimmed.split(/\r?\n/);
    let formatFields = ['Layer', 'Start', 'End', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text'];
    let inEvents = false;
    const cues: Array<{ startMs: number; start: string; end: string; text: string }> = [];

    for (const line of lines) {
      const l = line.trim();
      if (l.startsWith('[')) {
        inEvents = l.toLowerCase() === '[events]';
        continue;
      }
      if (inEvents && l.startsWith('Format:')) {
        formatFields = l.slice(7).split(',').map((s) => s.trim());
        continue;
      }
      if (l.startsWith('Dialogue:')) {
        const rest = l.slice(9).trim();
        const maxParts = formatFields.length;
        const parts: string[] = [];
        let cursor = 0;
        for (let i = 0; i < maxParts - 1; i++) {
          const comma = rest.indexOf(',', cursor);
          if (comma < 0) break;
          parts.push(rest.slice(cursor, comma).trim());
          cursor = comma + 1;
        }
        parts.push(rest.slice(cursor));
        const startIdx = formatFields.indexOf('Start');
        const endIdx = formatFields.indexOf('End');
        const textIdx = formatFields.indexOf('Text');
        const startRaw = parts[startIdx >= 0 ? startIdx : 1] || '';
        const endRaw = parts[endIdx >= 0 ? endIdx : 2] || '';
        let text = parts[textIdx >= 0 ? textIdx : parts.length - 1] || '';
        // Skip vector drawing lines ({\p1}...{\p0})
        if (/\{\\p[1-9]\d*\}/.test(text)) continue;
        text = text
          .replace(/\{[^}]*\}/g, '')
          .replace(/\\N/gi, '\n')
          .replace(/\\n/g, '\n')
          .replace(/\\h/g, ' ')
          .trim();
        if (!text) continue;
        const startVtt = assTimeToVtt(startRaw);
        const endVtt = assTimeToVtt(endRaw);
        const [sh, sm, ss] = startVtt.split(':');
        const startMs = Number(sh) * 3600000 + Number(sm) * 60000 + parseFloat(ss) * 1000;
        cues.push({ startMs, start: startVtt, end: endVtt, text });
      }
    }

    cues.sort((a, b) => a.startMs - b.startMs);
    const out = ['WEBVTT', ''];
    for (const c of cues) {
      out.push(`${c.start} --> ${c.end}`);
      out.push(c.text);
      out.push('');
    }
    return out.join('\n');
  }

  // Convert SRT timestamps (00:00:00,000 --> 00:00:00,000) to VTT
  const vttBody = trimmed.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${vttBody}`;
}

// -------------------------------------------------------------
// FlixCloud Fallback Host Helpers & XOR/Wrapper Decoding
// -------------------------------------------------------------
const flixFallbackMemory = new Map<string, { urlPrefix: string; timestamp: number }>();
const FLIX_FALLBACK_MEMORY_TTL = 20 * 60 * 1000;

function sanitizeFlixFallbackHost(rawFb: string | undefined): string | undefined {
  if (!rawFb) return undefined;
  const cleaned = rawFb.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  if (!cleaned || !/^[a-z0-9][a-z0-9.-]{2,120}$/i.test(cleaned)) return undefined;
  if (isPrivateOrLocalHostname(cleaned)) return undefined;
  return cleaned;
}

function sanitizeFlixVersionPrefix(rawVpfx: string | undefined): string | undefined {
  if (!rawVpfx) return undefined;
  const cleaned = rawVpfx.trim().replace(/^\/+|\/+$/g, '');
  if (/^_v[0-9]{1,3}$/i.test(cleaned)) return cleaned;
  return undefined;
}

function buildFlixFallbackUrls(targetUrl: string, fbHost?: string, vpfx?: string): string[] {
  const safeHost = sanitizeFlixFallbackHost(fbHost);
  if (!safeHost) return [];
  const safeVpfx = sanitizeFlixVersionPrefix(vpfx);
  try {
    const u = new URL(targetUrl);
    if (u.hostname.toLowerCase() === safeHost) return [];
    const candidates: string[] = [];
    if (safeVpfx && !u.pathname.startsWith(`/${safeVpfx}/`)) {
      candidates.push(`https://${safeHost}/${safeVpfx}${u.pathname}${u.search}`);
    }
    candidates.push(`https://${safeHost}${u.pathname}${u.search}`);
    return candidates.filter((cand) => {
      try {
        assertSafeExternalUrl(cand);
        return true;
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}

async function fetchBufferWithFlixFallback(
  targetUrl: string,
  customHeaders: Record<string, string>,
  timeoutMs: number,
  fbHost?: string,
  vpfx?: string
): Promise<{ status: number; headers: http.IncomingHttpHeaders; data: Buffer; usedUrl: string }> {
  const fallbackCandidates = buildFlixFallbackUrls(targetUrl, fbHost, vpfx);
  const parsedPrimary = new URL(targetUrl);
  const mem = flixFallbackMemory.get(parsedPrimary.hostname.toLowerCase());

  if (mem && Date.now() - mem.timestamp < FLIX_FALLBACK_MEMORY_TTL && fallbackCandidates.length > 0) {
    const preferred =
      fallbackCandidates.find((c) => c.startsWith(mem.urlPrefix)) || fallbackCandidates[0];
    try {
      const pHost = new URL(preferred).hostname.toLowerCase();
      const hdrs = { ...customHeaders };
      if (pHost.endsWith('.top')) delete hdrs.Origin;
      const r = await fetchBuffer(preferred, hdrs, timeoutMs);
      if (r.status >= 200 && r.status < 400) {
        return { ...r, usedUrl: preferred };
      }
    } catch {
      // Fall through to primary + full fallback chain
    }
  }

  let primaryRes: { status: number; headers: http.IncomingHttpHeaders; data: Buffer } | null = null;
  try {
    const hdrs = { ...customHeaders };
    if (parsedPrimary.hostname.toLowerCase().endsWith('.top')) delete hdrs.Origin;
    primaryRes = await fetchBuffer(targetUrl, hdrs, timeoutMs);
    if (primaryRes.status >= 200 && primaryRes.status < 400) {
      return { ...primaryRes, usedUrl: targetUrl };
    }
  } catch {
    // Primary failed, try fallbacks
  }

  for (const cand of fallbackCandidates) {
    try {
      const cUrl = new URL(cand);
      const hdrs = { ...customHeaders };
      if (cUrl.hostname.toLowerCase().endsWith('.top')) delete hdrs.Origin;
      const r = await fetchBuffer(cand, hdrs, timeoutMs);
      if (r.status >= 200 && r.status < 400) {
        const prefix = cUrl.pathname.startsWith('/_v')
          ? `https://${cUrl.hostname}/${cUrl.pathname.split('/')[1]}`
          : `https://${cUrl.hostname}`;
        flixFallbackMemory.set(parsedPrimary.hostname.toLowerCase(), {
          urlPrefix: prefix,
          timestamp: Date.now(),
        });
        return { ...r, usedUrl: cand };
      }
    } catch {
      // Try next candidate
    }
  }

  if (primaryRes) {
    return { ...primaryRes, usedUrl: targetUrl };
  }
  throw new Error('Upstream and fallback requests failed');
}

async function openUpstreamStreamWithFlixFallback(
  targetUrl: string,
  customHeaders: Record<string, string>,
  timeoutMs: number,
  fbHost?: string,
  vpfx?: string
): Promise<{ res: http.IncomingMessage; req: http.ClientRequest; finalUrl: string }> {
  const fallbackCandidates = buildFlixFallbackUrls(targetUrl, fbHost, vpfx);
  const parsedPrimary = new URL(targetUrl);
  const mem = flixFallbackMemory.get(parsedPrimary.hostname.toLowerCase());

  if (mem && Date.now() - mem.timestamp < FLIX_FALLBACK_MEMORY_TTL && fallbackCandidates.length > 0) {
    const preferred =
      fallbackCandidates.find((c) => c.startsWith(mem.urlPrefix)) || fallbackCandidates[0];
    try {
      const pUrl = new URL(preferred);
      const hdrs = { ...customHeaders };
      if (pUrl.hostname.toLowerCase().endsWith('.top')) delete hdrs.Origin;
      const opened = await openUpstreamStream(preferred, hdrs, timeoutMs);
      if ((opened.res.statusCode || 200) < 400) {
        return opened;
      }
      opened.req.destroy();
    } catch {
      // Fall through to normal order
    }
  }

  let lastHttpFailureOpened: { res: http.IncomingMessage; req: http.ClientRequest; finalUrl: string } | null = null;
  let primaryErr: Error | null = null;

  try {
    const hdrs = { ...customHeaders };
    if (parsedPrimary.hostname.toLowerCase().endsWith('.top')) delete hdrs.Origin;
    const primaryOpened = await openUpstreamStream(targetUrl, hdrs, timeoutMs);
    const st = primaryOpened.res.statusCode || 200;
    if (st < 400 || fallbackCandidates.length === 0) {
      return primaryOpened;
    }
    // Keep primary error response as fallback status in case all fallback CDNs also return 4xx/5xx
    lastHttpFailureOpened = primaryOpened;
  } catch (err: any) {
    primaryErr = err instanceof Error ? err : new Error(String(err));
    if (fallbackCandidates.length === 0) {
      throw primaryErr;
    }
  }

  for (const cand of fallbackCandidates) {
    try {
      const cUrl = new URL(cand);
      const hdrs = { ...customHeaders };
      if (cUrl.hostname.toLowerCase().endsWith('.top')) delete hdrs.Origin;
      const opened = await openUpstreamStream(cand, hdrs, timeoutMs);
      const st = opened.res.statusCode || 200;
      if (st < 400) {
        if (lastHttpFailureOpened) {
          try {
            lastHttpFailureOpened.req.destroy();
          } catch {}
          lastHttpFailureOpened = null;
        }
        const prefix = cUrl.pathname.startsWith('/_v')
          ? `https://${cUrl.hostname}/${cUrl.pathname.split('/')[1]}`
          : `https://${cUrl.hostname}`;
        flixFallbackMemory.set(parsedPrimary.hostname.toLowerCase(), {
          urlPrefix: prefix,
          timestamp: Date.now(),
        });
        return opened;
      }
      opened.req.destroy();
    } catch {
      // Try next candidate
    }
  }

  if (lastHttpFailureOpened) {
    return lastHttpFailureOpened;
  }
  throw primaryErr || new Error('Upstream and fallback CDN requests failed');
}

function decodeFlixcloudPlaylist(fullBuf: Buffer, pkB64?: string): string {
  const rawText = fullBuf.toString('utf-8');
  if (rawText.trimStart().startsWith('#EXTM3U')) {
    return rawText;
  }
  if (!pkB64) {
    return rawText;
  }
  try {
    const key = Buffer.from(pkB64, 'base64');
    if (key.length === 0) return rawText;
    const cipher = Buffer.from(rawText.trim(), 'base64');
    const plain = Buffer.alloc(cipher.length);
    for (let i = 0; i < cipher.length; i++) {
      plain[i] = cipher[i] ^ key[i % key.length];
    }
    const decoded = plain.toString('utf-8');
    if (decoded.trimStart().startsWith('#EXTM3U')) {
      return decoded;
    }
  } catch {
    // Fallback to raw text
  }
  return rawText;
}

const FLIXCLOUD_HLS_XOR = [157, 42, 241, 71, 179, 142, 92, 112, 166, 25, 228, 59, 216, 98, 15, 197];
const FLIXCLOUD_SEG_XOR = Buffer.from('FLIXCLOUD2025!', 'utf-8');

function unwrapFlixcloudSegment(buf: Buffer): Buffer {
  if (buf.length < 16) return buf;
  const isWebp =
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP';
  const isPng =
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a;
  if (!isWebp && !isPng) {
    return buf;
  }

  // Legacy 'FLIX' marker check if present directly after header
  const flixIdx = buf.indexOf(Buffer.from('FLIX', 'ascii'));
  if (flixIdx >= 8 && flixIdx <= 32 && flixIdx + 12 <= buf.length) {
    const legacyPayload = buf.subarray(flixIdx + 4);
    if (legacyPayload.length > 0) {
      const legacyOut = Buffer.alloc(legacyPayload.length);
      for (let i = 0; i < legacyPayload.length; i++) {
        legacyOut[i] = legacyPayload[i] ^ FLIXCLOUD_SEG_XOR[i % FLIXCLOUD_SEG_XOR.length];
      }
      if (legacyOut[0] === 0x47) return legacyOut;
    }
  }

  // Standard FlixCloud HLS v105 unwrapping: 12-byte WEBP header or 8-byte PNG header
  const headerLen = isWebp ? 12 : 8;
  const payload = buf.subarray(headerLen);
  if (payload.length === 0) return buf;
  // Byte 0 == 0x47 ('G') means unencrypted MPEG-TS segment
  if (payload[0] === 0x47) {
    return payload;
  }
  const out = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) {
    out[i] = payload[i] ^ FLIXCLOUD_HLS_XOR[i & 15];
  }
  return out;
}

app.get('/api/player/subtitle', async (req: Request, res: Response) => {
  const targetUrl = req.query.url as string;
  if (!targetUrl) return res.status(400).send('url parameter required');
  try {
    const parsedUrl = assertSafeExternalUrl(targetUrl);
    const referer = resolveSafeReferer(req.query.ref as string | undefined, 'https://megaplay.buzz/');
    const fbHost = sanitizeFlixFallbackHost(req.query.fb as string | undefined);
    const origin = new URL(referer).origin;
    const subHeaders: Record<string, string> = {
      Referer: referer,
    };
    if (!parsedUrl.hostname.toLowerCase().endsWith('.top')) {
      subHeaders.Origin = origin;
    }
    const upstream = await fetchBufferWithFlixFallback(parsedUrl.toString(), subHeaders, 12000, fbHost);
    res.status(upstream.status);
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    const vtt = convertSubtitleToVtt(upstream.data.toString('utf-8'));
    res.send(vtt);
  } catch (err: any) {
    res.status(502).send('Failed to proxy subtitle track: ' + err.message);
  }
});

// -------------------------------------------------------------
// 3. API: HLS Proxy & Streamer (/api/player/hls-stream)
// -------------------------------------------------------------
function openHttp2UpstreamStream(
  targetUrl: string,
  customHeaders: Record<string, string>,
  timeoutMs = 25000,
  redirectsLeft = 5
): Promise<{ res: http.IncomingMessage; req: http.ClientRequest; finalUrl: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let client: http2.ClientHttp2Session | null = null;
    let h2Stream: http2.ClientHttp2Stream | null = null;
    const passThrough = new PassThrough();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let destroyed = false;

    const cleanupSession = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (destroyed) return;
      destroyed = true;
      try {
        h2Stream?.destroy();
      } catch {}
      try {
        client?.close();
      } catch {}
    };

    const reqAdapter = {
      destroy: (err?: Error) => {
        cleanupSession();
        if (err) {
          passThrough.destroy(err);
        } else {
          passThrough.destroy();
        }
      },
      on: (event: string, listener: (...args: any[]) => void) => {
        passThrough.on(event, listener);
        return reqAdapter;
      },
      off: (event: string, listener: (...args: any[]) => void) => {
        passThrough.off(event, listener);
        return reqAdapter;
      },
    } as unknown as http.ClientRequest;

    try {
      const u = new URL(targetUrl);
      const mergedHeaders: Record<string, string> = {
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        ...customHeaders,
      };

      timer = setTimeout(() => {
        const timeoutErr = new Error(`HTTP/2 upstream timeout after ${timeoutMs}ms for ${u.hostname}`);
        if (!settled) {
          settled = true;
          cleanupSession();
          reject(timeoutErr);
        } else {
          reqAdapter.destroy(timeoutErr);
        }
      }, timeoutMs);

      client = http2.connect(u.origin);
      client.on('error', (err) => {
        if (!settled) {
          settled = true;
          cleanupSession();
          reject(err);
        } else {
          passThrough.destroy(err);
        }
      });

      h2Stream = client.request(toHttp2RequestHeaders(u, mergedHeaders));

      h2Stream.on('error', (err) => {
        if (!settled) {
          settled = true;
          cleanupSession();
          reject(err);
        } else {
          cleanupSession();
          passThrough.destroy(err);
        }
      });

      h2Stream.on('response', (headers) => {
        const statusCode = Number(headers[':status'] || 200);
        const cleanHeaders: http.IncomingHttpHeaders = {};
        for (const [k, v] of Object.entries(headers)) {
          if (!k.startsWith(':') && v !== undefined) {
            cleanHeaders[k.toLowerCase()] = v as any;
          }
        }

        const locationHeader = Array.isArray(cleanHeaders.location)
          ? cleanHeaders.location[0]
          : cleanHeaders.location;

        if (statusCode >= 300 && statusCode < 400 && locationHeader && redirectsLeft > 0) {
          const redirectUrl = new URL(locationHeader, targetUrl).toString();
          try {
            assertSafeExternalUrl(redirectUrl);
          } catch (redirectErr: any) {
            if (!settled) {
              settled = true;
              cleanupSession();
              reject(redirectErr);
            }
            return;
          }
          if (!settled) {
            settled = true;
            cleanupSession();
            openUpstreamStream(redirectUrl, customHeaders, timeoutMs, redirectsLeft - 1)
              .then(resolve)
              .catch(reject);
          }
          return;
        }

        const resAdapter = Object.assign(passThrough, {
          statusCode,
          headers: cleanHeaders,
        }) as unknown as http.IncomingMessage;

        if (!settled) {
          settled = true;
          resolve({ res: resAdapter, req: reqAdapter, finalUrl: targetUrl });
        }
      });

      h2Stream.pipe(passThrough);
      h2Stream.on('end', () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        try {
          client?.close();
        } catch {}
      });
      h2Stream.end();
    } catch (err: any) {
      if (!settled) {
        settled = true;
        cleanupSession();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
  });
}

function openUpstreamStream(
  targetUrl: string,
  customHeaders: Record<string, string>,
  timeoutMs = 25000,
  redirectsLeft = 5
): Promise<{ res: http.IncomingMessage; req: http.ClientRequest; finalUrl: string }> {
  try {
    const uCheck = new URL(targetUrl);
    if (
      uCheck.protocol === 'https:' &&
      requiresHttp2Host(uCheck.hostname, customHeaders.Referer || customHeaders.referer)
    ) {
      return openHttp2UpstreamStream(targetUrl, customHeaders, timeoutMs, redirectsLeft);
    }
  } catch {
    // proceed to standard path
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const u = new URL(targetUrl);
    const isHttps = u.protocol === 'https:';
    const lib = isHttps ? https : http;

    const req = lib.request(
      {
        hostname: u.hostname,
        port: u.port || (isHttps ? 443 : 80),
        path: u.pathname + u.search,
        method: 'GET',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          ...customHeaders,
        },
      },
      (upstreamRes) => {
        if (
          upstreamRes.statusCode &&
          upstreamRes.statusCode >= 300 &&
          upstreamRes.statusCode < 400 &&
          upstreamRes.headers.location &&
          redirectsLeft > 0
        ) {
          upstreamRes.resume();
          const redirectUrl = new URL(upstreamRes.headers.location, targetUrl).toString();
          try {
            assertSafeExternalUrl(redirectUrl);
          } catch (redirectErr: any) {
            if (!settled) {
              settled = true;
              reject(redirectErr);
            }
            return;
          }
          openUpstreamStream(redirectUrl, customHeaders, timeoutMs, redirectsLeft - 1)
            .then((val) => {
              if (!settled) {
                settled = true;
                resolve(val);
              }
            })
            .catch((err) => {
              if (!settled) {
                settled = true;
                reject(err);
              }
            });
          return;
        }

        if (!settled) {
          settled = true;
          resolve({ res: upstreamRes, req, finalUrl: targetUrl });
        }
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Upstream timeout after ${timeoutMs}ms for ${u.hostname}`));
    });

    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    req.end();
  });
}

app.get('/api/player/hls-stream', async (req: Request, res: Response) => {
  const targetUrl = req.query.url as string;
  if (!targetUrl) {
    return res.status(400).send('url parameter required');
  }

  let validatedTarget: URL;
  try {
    validatedTarget = assertSafeExternalUrl(targetUrl);
  } catch (err: any) {
    return res.status(400).send('Blocked or invalid stream URL: ' + (err?.message || 'invalid'));
  }

  const rawRef = req.query.ref as string | undefined;
  const rawPk = typeof req.query.pk === 'string' && req.query.pk ? req.query.pk : undefined;
  const rawFlix = req.query.flix === '1' ? '1' : undefined;
  const rawFb = sanitizeFlixFallbackHost(req.query.fb as string | undefined);
  const rawVpfx = sanitizeFlixVersionPrefix(req.query.vpfx as string | undefined);

  const referer = resolveSafeReferer(rawRef, 'https://megaplay.buzz/');
  const origin = new URL(referer).origin;
  const extraProxyParams =
    rawRef || rawPk || rawFlix || rawFb || rawVpfx
      ? {
          ref: rawRef ? referer : undefined,
          pk: rawPk,
          flix: rawFlix,
          fb: rawFb,
          vpfx: rawVpfx,
        }
      : undefined;

  const upstreamHeaders: Record<string, string> = {
    Referer: referer,
  };
  if (!validatedTarget.hostname.toLowerCase().endsWith('.top')) {
    upstreamHeaders.Origin = origin;
  }

  let clientClosed = false;
  const markClientClosed = () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
  };
  res.on('close', markClientClosed);

  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (clientClosed || res.headersSent) return;

    let opened: { res: http.IncomingMessage; req: http.ClientRequest; finalUrl: string } | null = null;
    try {
      opened = await openUpstreamStreamWithFlixFallback(
        validatedTarget.toString(),
        upstreamHeaders,
        25000,
        rawFb,
        rawVpfx
      );
      if (clientClosed) {
        opened.req.destroy();
        return;
      }

      const { res: upstreamRes, req: upstreamReq, finalUrl } = opened;
      const upstreamStatus = upstreamRes.statusCode || 200;
      if (upstreamStatus >= 400) {
        upstreamReq.destroy();
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        return res.status(upstreamStatus).send(`Upstream stream returned HTTP ${upstreamStatus}`);
      }

      const contentType = (upstreamRes.headers['content-type'] || '').toLowerCase();
      const pathnameLower = validatedTarget.pathname.toLowerCase();
      const finalPathLower = (() => {
        try {
          return new URL(finalUrl).pathname.toLowerCase();
        } catch {
          return finalUrl.toLowerCase();
        }
      })();

      const isKeyFile =
        pathnameLower.endsWith('.bin') ||
        pathnameLower.endsWith('.key') ||
        finalPathLower.endsWith('.bin') ||
        finalPathLower.endsWith('.key') ||
        finalUrl.includes('key.bin');

      const urlOrMimeIsM3u8 =
        !isKeyFile &&
        (finalPathLower.includes('.m3u8') ||
          pathnameLower.includes('.m3u8') ||
          contentType.includes('mpegurl'));

      const isFlixWrappedSeg =
        Boolean(rawFlix) &&
        !urlOrMimeIsM3u8 &&
        !isKeyFile &&
        (pathnameLower.endsWith('.webp') ||
          finalPathLower.endsWith('.webp') ||
          pathnameLower.endsWith('.png') ||
          finalPathLower.endsWith('.png'));

      const shouldBufferWhole = urlOrMimeIsM3u8 || isKeyFile || isFlixWrappedSeg;

      if (shouldBufferWhole) {
        const chunks: Buffer[] = [];
        await new Promise<void>((resolve, reject) => {
          const abortHandler = () => {
            if (!res.writableEnded) upstreamReq.destroy();
          };
          const onUpstreamError = (err: Error) => {
            cleanup();
            reject(err);
          };
          const cleanup = () => {
            res.off('close', abortHandler);
            upstreamReq.off('error', onUpstreamError);
          };
          res.once('close', abortHandler);
          upstreamReq.on('error', onUpstreamError);
          upstreamRes.on('data', (c: Buffer) => chunks.push(c));
          upstreamRes.on('end', () => {
            cleanup();
            resolve();
          });
          upstreamRes.on('error', onUpstreamError);
        });

        if (clientClosed) return;
        const fullBuf = Buffer.concat(chunks);

        if (isKeyFile) {
          res.status(upstreamRes.statusCode || 200);
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Allow-Headers', '*');
          res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('Content-Length', String(fullBuf.length));
          res.setHeader('Cache-Control', 'no-cache');
          return res.send(fullBuf);
        }

        if (isFlixWrappedSeg) {
          const segBuf = unwrapFlixcloudSegment(fullBuf);
          const boxTag = segBuf.length >= 8 ? segBuf.subarray(4, 8).toString('ascii') : '';
          const isMp4Magic =
            boxTag === 'ftyp' || boxTag === 'styp' || boxTag === 'moof' || boxTag === 'sidx' || boxTag === 'moov';
          res.status(upstreamRes.statusCode || 200);
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Allow-Headers', '*');
          res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
          res.setHeader('Content-Type', isMp4Magic ? 'video/mp4' : 'video/mp2t');
          res.setHeader('Content-Length', String(segBuf.length));
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Cache-Control', 'public, max-age=31536000');
          return res.send(segBuf);
        }

        const text = rawFlix ? decodeFlixcloudPlaylist(fullBuf, rawPk) : fullBuf.toString('utf-8');
        const rewritten = rewriteM3u8(text, finalUrl, extraProxyParams);
        res.status(upstreamRes.statusCode || 200);
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Cache-Control', 'no-cache');
        return res.send(rewritten);
      }

      // Stream binary media segments directly (peeking first chunk in case playlist lacks .m3u8 extension)
      await new Promise<void>((resolve, reject) => {
        let headerDecided = false;
        const playlistChunks: Buffer[] = [];
        let isPlaylist = false;
        let finished = false;

        const onClientClose = () => {
          if (!res.writableEnded && !finished) {
            finished = true;
            cleanup();
            upstreamReq.destroy();
            resolve();
          }
        };

        const onUpstreamError = (err: Error) => {
          if (!finished) {
            finished = true;
            cleanup();
            reject(err);
          }
        };

        const cleanup = () => {
          res.off('close', onClientClose);
          upstreamReq.off('error', onUpstreamError);
        };

        res.once('close', onClientClose);
        upstreamReq.on('error', onUpstreamError);

        upstreamRes.on('data', (chunk: Buffer) => {
          if (clientClosed || finished) return;

          if (!headerDecided) {
            headerDecided = true;
            if (chunk.slice(0, 7).toString('utf-8').startsWith('#EXTM3U')) {
              isPlaylist = true;
              playlistChunks.push(chunk);
              return;
            }

            res.status(upstreamRes.statusCode || 200);
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Headers', '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
            if (upstreamRes.headers['content-length']) {
              res.setHeader('Content-Length', upstreamRes.headers['content-length']);
            }
            const boxTag = chunk.length >= 8 ? chunk.subarray(4, 8).toString('ascii') : '';
            const isMp4Magic =
              boxTag === 'ftyp' || boxTag === 'styp' || boxTag === 'moof' || boxTag === 'sidx' || boxTag === 'moov';
            const isMp4Ext =
              !rawFlix &&
              (pathnameLower.endsWith('.mp4') ||
                pathnameLower.endsWith('.m4s') ||
                finalPathLower.endsWith('.mp4') ||
                finalPathLower.endsWith('.m4s') ||
                pathnameLower.endsWith('.gif') ||
                pathnameLower.endsWith('.png') ||
                finalPathLower.endsWith('.gif') ||
                finalPathLower.endsWith('.png'));
            res.setHeader('Content-Type', isMp4Magic || isMp4Ext ? 'video/mp4' : 'video/mp2t');
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Cache-Control', 'public, max-age=31536000');
          }

          if (isPlaylist) {
            playlistChunks.push(chunk);
          } else {
            const canContinue = res.write(chunk);
            if (!canContinue) {
              upstreamRes.pause();
              res.once('drain', () => upstreamRes.resume());
            }
          }
        });

        upstreamRes.on('end', () => {
          if (finished) return;
          finished = true;
          cleanup();
          if (clientClosed) return resolve();

          if (!headerDecided) {
            res.status(upstreamRes.statusCode || 200);
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end();
            return resolve();
          }

          if (isPlaylist) {
            const rawBuf = Buffer.concat(playlistChunks);
            const text = rawFlix ? decodeFlixcloudPlaylist(rawBuf, rawPk) : rawBuf.toString('utf-8');
            const rewritten = rewriteM3u8(text, finalUrl, extraProxyParams);
            res.status(upstreamRes.statusCode || 200);
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Headers', '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
            res.setHeader('Cache-Control', 'no-cache');
            res.send(rewritten);
          } else {
            res.end();
          }
          resolve();
        });

        upstreamRes.on('error', onUpstreamError);
      });

      return;
    } catch (err: any) {
      if (opened) {
        try {
          opened.req.destroy();
        } catch {}
      }
      if (clientClosed || res.headersSent) {
        if (res.headersSent && !res.writableEnded) {
          res.end();
        }
        return;
      }
      if (attempt < maxAttempts) {
        continue;
      }
      console.warn('HLS stream proxy error after retry:', err?.message || err);
      return res.status(504).send('HLS stream proxy error: ' + (err?.message || 'Upstream timeout'));
    }
  }
});

// -------------------------------------------------------------
// 4. API: Sandbox-Free Embed Proxy (/api/player/embed)
// -------------------------------------------------------------
app.get('/api/player/embed', async (req: Request, res: Response) => {
  const rawEmbedUrl = req.query.url as string;
  if (!rawEmbedUrl) {
    return res.status(400).send('url parameter required');
  }

  try {
    let embedUrl = rawEmbedUrl;
    if (embedUrl.startsWith('anikoto-srv://')) {
      const resolved = await resolveAnikotoSrvToEmbedUrl(embedUrl);
      embedUrl = resolved.embedUrl;
    }

    const parsedEmbedUrl = assertSafeExternalUrl(embedUrl);
    const upstream = await fetchBuffer(parsedEmbedUrl.toString(), {
      Referer: `${ANIKOTOTV_BASE}/`,
      Origin: ANIKOTOTV_BASE,
    });

    if (upstream.status !== 200) {
      return res.status(upstream.status).send(`Provider returned ${upstream.status}`);
    }

    let html = upstream.data.toString('utf-8');

    const initialHideSkip = String(req.query.hideSkip || '') === '1';

    // Neutralize the anti-sandbox detection script & hostname redirect on iframe execution
    const polyfillScript = `
    <style id="as-hide-skip" ${initialHideSkip ? '' : 'media="not all"'}>
      #skip-intro-handle, #skip-outro-handle, #overlay-control-handle .botright {
        display: none !important;
        visibility: hidden !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }
    </style>
    <script>
      (function() {
        try {
          var p = new URLSearchParams(window.location.search || '');
          if (p.get('bypass_host') !== '1') {
            p.set('bypass_host', '1');
            history.replaceState(null, '', window.location.pathname + '?' + p.toString());
          }
        } catch(e) {}
        try {
          Object.defineProperty(document, 'domain', {
            get: function() { return location.hostname; },
            set: function() { return location.hostname; },
            configurable: true
          });
        } catch(e) {}
        window.SandboxDetector = {
          DEFAULT_MESSAGE: "",
          isTopLevel: function() { return false; },
          detect: async function() { return false; },
          run: async function(t) { if (t && t.onAllowed) t.onAllowed(); return false; },
          showBlockMessage: function() {}
        };
        window.addEventListener('message', function(ev) {
          var d = ev && ev.data;
          if (!d || typeof d !== 'object') return;
          if (d.cmd === 'HIDE_SKIP') {
            var st = document.getElementById('as-hide-skip');
            if (st) st.setAttribute('media', d.value ? 'all' : 'not all');
          } else if (d.cmd === 'PLAY' && typeof window.jwplayer === 'function') {
            try { window.jwplayer().play(true); } catch(e) {}
          } else if (d.cmd === 'PAUSE' && typeof window.jwplayer === 'function') {
            try { window.jwplayer().pause(true); } catch(e) {}
          }
        });
      })();
    </script>
    `;

    // Replace app.main.js with our neutral JS endpoint
    html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (tag) => {
      if (/src="[^"]*app\.main\.js[^"]*"/i.test(tag)) {
        return `<script src="/api/player/app.main.neutral.js"></script>`;
      }
      return tag;
    });

    // Inject polyfill right after <head>
    html = html.replace(/<head>/i, `<head>${polyfillScript}`);

    // Proxy the base_url inside settings
    html = html.replace(
      /base_url\s*:\s*['"]https:\/\/megaplay\.buzz\/?['"]/g,
      `base_url: '/api/player/megaplay-api/'`
    );

    if (String(req.query.autoPlay || '') === '0') {
      html = html.replace(/autoPlay\s*:\s*["']1["']/g, 'autoPlay: "0"');
    }

    res.setHeader('Content-Type', 'text/html; charset=UTF-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.send(html);
  } catch (err: any) {
    return res.status(502).send('Embed proxy error: ' + err.message);
  }
});

// -------------------------------------------------------------
// 5. API: Neutral app.main.neutral.js for embed
// -------------------------------------------------------------
app.get('/api/player/app.main.neutral.js', (_req: Request, res: Response) => {
  const neutralJs = `
    (function(g) {
      g.SandboxDetector = {
        DEFAULT_MESSAGE: "",
        isTopLevel: function() { return false; },
        detect: async function() { return false; },
        run: async function(t) { if (t && t.onAllowed) t.onAllowed(); return false; },
        showBlockMessage: function() {}
      };
    })(typeof globalThis !== 'undefined' ? globalThis : window);
  `;
  res.setHeader('Content-Type', 'application/javascript; charset=UTF-8');
  res.send(neutralJs);
});

// -------------------------------------------------------------
// 6. API: MegaPlay API Proxy (/api/player/megaplay-api/*)
// -------------------------------------------------------------
app.use('/api/player/megaplay-api', async (req: Request, res: Response) => {
  const rawPath = req.originalUrl.replace(/^\/api\/player\/megaplay-api/, '') || '/';
  const normalizedPath = rawPath.replace(/^\/+/, '');
  const targetUrl = new URL(normalizedPath, 'https://megaplay.buzz/').toString();
  try {
    const upstream = await fetchBuffer(targetUrl, {
      Referer: 'https://megaplay.buzz/',
      Origin: 'https://megaplay.buzz',
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json',
    });
    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers['content-type'] || 'application/json');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.send(upstream.data);
  } catch (err: any) {
    res.status(502).json({ error: err.message });
  }
});


// -------------------------------------------------------------
// 7. Mount Vite in Dev Mode or Serve Static in Production
// -------------------------------------------------------------
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      root: __dirname,
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        return res.status(404).json({ ok: false, error: 'API route not found' });
      }
      return res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AniStream Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
