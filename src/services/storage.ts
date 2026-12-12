import { Bookmark, ContinueWatchingItem, PlayerSettings } from '../types/anime';

const SETTINGS_KEY = 'anistream_player_settings';
const BOOKMARKS_KEY = 'anistream_bookmarks';
const HISTORY_KEY = 'anistream_watch_history';
const CONTINUE_WATCHING_KEY = 'anistream_continue_watching';
const ANIME_SUBTITLE_KEY = 'anistream_anime_subtitles';
const MAX_CONTINUE_WATCHING_ITEMS = 20;

export const DEFAULT_SETTINGS: PlayerSettings = {
  autoPlay: true,
  autoSkipIntro: true,
  autoSkipOutro: true,
  hideSkipButtons: false,
  autoNext: true,
  lightMode: false,
  preferredServer: 'megaplay',
  autoServer: true,
  preferredAudio: 'sub',
};

export function getPlayerSettings(): PlayerSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch (e) {
    console.error('Failed to parse player settings:', e);
    return DEFAULT_SETTINGS;
  }
}

export function savePlayerSettings(settings: Partial<PlayerSettings>): PlayerSettings {
  try {
    const current = getPlayerSettings();
    const updated = { ...current, ...settings };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(updated));
    return updated;
  } catch (e) {
    console.error('Failed to save player settings:', e);
    return DEFAULT_SETTINGS;
  }
}

export function getBookmarks(): Bookmark[] {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    console.error('Failed to parse bookmarks:', e);
    return [];
  }
}

export function isAnimeBookmarked(animeId: number): boolean {
  const bookmarks = getBookmarks();
  return bookmarks.some((b) => b.animeId === animeId);
}

export function toggleBookmark(bookmark: Omit<Bookmark, 'addedAt'>): boolean {
  try {
    const bookmarks = getBookmarks();
    const existingIndex = bookmarks.findIndex((b) => b.animeId === bookmark.animeId);
    let updated: Bookmark[];

    if (existingIndex >= 0) {
      // Remove
      updated = bookmarks.filter((b) => b.animeId !== bookmark.animeId);
      localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(updated));
      window.dispatchEvent(new Event('anistream-bookmarks-changed'));
      return false; // now unbookmarked
    } else {
      // Add
      const newEntry: Bookmark = {
        ...bookmark,
        addedAt: Date.now(),
      };
      updated = [newEntry, ...bookmarks];
      localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(updated));
      window.dispatchEvent(new Event('anistream-bookmarks-changed'));
      return true; // now bookmarked
    }
  } catch (e) {
    console.error('Failed to toggle bookmark:', e);
    return false;
  }
}

export function updateBookmarkProgress(animeId: number, episodeNumber: number): void {
  try {
    const bookmarks = getBookmarks();
    const idx = bookmarks.findIndex((b) => b.animeId === animeId);
    if (idx >= 0) {
      bookmarks[idx].lastEpisodeWatched = episodeNumber;
      bookmarks[idx].lastWatchedAt = Date.now();
      localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(bookmarks));
    }
  } catch (e) {
    console.error('Failed to update bookmark progress:', e);
  }
}

export function removeBookmark(animeId: number): void {
  try {
    const bookmarks = getBookmarks();
    const updated = bookmarks.filter((b) => b.animeId !== animeId);
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(updated));
    window.dispatchEvent(new Event('anistream-bookmarks-changed'));
  } catch (e) {
    console.error('Failed to remove bookmark:', e);
  }
}

export function getWatchHistory(): Record<number, { episodeNumber: number; timestamp: number }> {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

export function recordWatchHistory(animeId: number, episodeNumber: number): void {
  try {
    const history = getWatchHistory();
    history[animeId] = {
      episodeNumber,
      timestamp: Date.now(),
    };
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    updateBookmarkProgress(animeId, episodeNumber);
  } catch (e) {
    console.error('Failed to record watch history:', e);
  }
}

export function getContinueWatching(): ContinueWatchingItem[] {
  try {
    const raw = localStorage.getItem(CONTINUE_WATCHING_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.animeId === 'number' && typeof item.episodeNumber === 'number')
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch (e) {
    console.error('Failed to parse continue watching list:', e);
    return [];
  }
}

export function getResumeTime(animeId: number, episodeNumber: number): number {
  const list = getContinueWatching();
  const match = list.find((item) => item.animeId === animeId && item.episodeNumber === episodeNumber);
  if (!match || !Number.isFinite(match.currentTime) || match.currentTime < 3) {
    return 0;
  }
  if (match.duration > 0 && match.currentTime >= match.duration - 5) {
    return 0;
  }
  return Math.floor(match.currentTime);
}

export function upsertContinueWatching(entry: Omit<ContinueWatchingItem, 'updatedAt'>): void {
  try {
    const list = getContinueWatching();
    const existing = list.find((item) => item.animeId === entry.animeId);
    const sameEpisode = existing && existing.episodeNumber === entry.episodeNumber;

    const merged: ContinueWatchingItem = {
      ...entry,
      isAdult: entry.isAdult !== undefined ? Boolean(entry.isAdult) : existing?.isAdult,
      currentTime:
        entry.currentTime > 0
          ? entry.currentTime
          : sameEpisode && existing.currentTime > 0
            ? existing.currentTime
            : 0,
      duration:
        entry.duration > 0
          ? entry.duration
          : sameEpisode && existing.duration > 0
            ? existing.duration
            : 0,
      updatedAt: Date.now(),
    };

    const filtered = list.filter((item) => item.animeId !== entry.animeId);
    const updated = [merged, ...filtered].slice(0, MAX_CONTINUE_WATCHING_ITEMS);
    localStorage.setItem(CONTINUE_WATCHING_KEY, JSON.stringify(updated));
  } catch (e) {
    console.error('Failed to save continue watching entry:', e);
  }
}

export function updateContinueWatchingProgress(
  animeId: number,
  episodeNumber: number,
  currentTime: number,
  duration: number
): void {
  try {
    if (!Number.isFinite(currentTime) || currentTime < 0) return;
    const list = getContinueWatching();
    const idx = list.findIndex((item) => item.animeId === animeId);
    if (idx < 0) return;

    const current = list[idx];
    const updatedItem: ContinueWatchingItem = {
      ...current,
      episodeNumber,
      currentTime: Math.floor(currentTime),
      duration: Number.isFinite(duration) && duration > 0 ? Math.floor(duration) : current.duration,
      updatedAt: Date.now(),
    };

    const filtered = list.filter((item) => item.animeId !== animeId);
    const updated = [updatedItem, ...filtered].slice(0, MAX_CONTINUE_WATCHING_ITEMS);
    localStorage.setItem(CONTINUE_WATCHING_KEY, JSON.stringify(updated));
  } catch (e) {
    console.error('Failed to update continue watching progress:', e);
  }
}

export function removeContinueWatching(animeId: number): void {
  try {
    const list = getContinueWatching();
    const updated = list.filter((item) => item.animeId !== animeId);
    localStorage.setItem(CONTINUE_WATCHING_KEY, JSON.stringify(updated));
  } catch (e) {
    console.error('Failed to remove continue watching item:', e);
  }
}

export function syncBookmarkAdultStatus(animeId: number, isAdult: boolean): void {
  try {
    const bookmarks = getBookmarks();
    let changed = false;
    const updated = bookmarks.map((b) => {
      if (b.animeId === animeId && b.isAdult !== isAdult) {
        changed = true;
        return { ...b, isAdult };
      }
      return b;
    });
    if (changed) {
      localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(updated));
    }
  } catch (e) {
    console.error('Failed to sync bookmark adult status:', e);
  }
}

export function syncContinueWatchingAdultStatus(animeId: number, isAdult: boolean): void {
  try {
    const list = getContinueWatching();
    let changed = false;
    const updated = list.map((item) => {
      if (item.animeId === animeId && item.isAdult !== isAdult) {
        changed = true;
        return { ...item, isAdult };
      }
      return item;
    });
    if (changed) {
      localStorage.setItem(CONTINUE_WATCHING_KEY, JSON.stringify(updated));
    }
  } catch (e) {
    console.error('Failed to sync continue watching adult status:', e);
  }
}

export function deleteAllAnimeData(animeId: number): void {
  try {
    // 1. Remove from Continue Watching (includes resume currentTime & duration)
    removeContinueWatching(animeId);

    // 2. Remove from Watch History
    const history = getWatchHistory();
    if (Object.prototype.hasOwnProperty.call(history, animeId)) {
      delete history[animeId];
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    }

    // 3. Remove from Bookmarks
    removeBookmark(animeId);

    // 4. Remove saved subtitle preference for this anime
    const rawSubs = localStorage.getItem(ANIME_SUBTITLE_KEY);
    if (rawSubs) {
      const subMap = JSON.parse(rawSubs) as Record<string, string>;
      if (Object.prototype.hasOwnProperty.call(subMap, String(animeId))) {
        delete subMap[String(animeId)];
        localStorage.setItem(ANIME_SUBTITLE_KEY, JSON.stringify(subMap));
      }
    }
  } catch (e) {
    console.error('Failed to delete all anime data:', e);
  }
}

export function getAnimeSubtitlePreference(animeId: number | string | undefined): string | null {
  if (animeId === undefined || animeId === null || animeId === '') return null;
  try {
    const raw = localStorage.getItem(ANIME_SUBTITLE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, string>;
    const val = map[String(animeId)];
    return typeof val === 'string' && val.length > 0 ? val : null;
  } catch {
    return null;
  }
}

export function saveAnimeSubtitlePreference(animeId: number | string | undefined, label: string): void {
  if (animeId === undefined || animeId === null || animeId === '') return;
  try {
    const raw = localStorage.getItem(ANIME_SUBTITLE_KEY);
    const map: Record<string, string> = raw ? JSON.parse(raw) : {};
    map[String(animeId)] = label;
    localStorage.setItem(ANIME_SUBTITLE_KEY, JSON.stringify(map));
  } catch (e) {
    console.error('Failed to save subtitle preference:', e);
  }
}
