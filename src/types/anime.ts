export interface AnimeItem {
  id: number;
  title: string;
  alternative?: string;
  titles?: string;
  native?: string;
  slug?: string;
  rating?: string;
  poster: string;
  is_dub?: number;
  is_sub?: number;
  description: string;
  aired?: string;
  season?: string;
  year?: number;
  duration?: string;
  status: string;
  score?: string;
  mal_id?: string;
  episodes?: string;
  ani_id?: string;
  source?: string;
  s_id?: number;
  background_image?: string;
  clear_logo?: string;
  clean_title?: string;
  is_adult?: boolean;
  updated_at?: string;
  next_air_schedule_time?: number;
  next_air_ep?: number;
  terms_by_type?: {
    genre?: string[];
    type?: string[];
  };
}

export interface Episode {
  id: number;
  title: string;
  jp_title?: string;
  description?: string;
  thumbnail?: string;
  airDate?: string;
  number: number;
  is_filler?: boolean;
  episode_embed_id?: string;
  embed_url: {
    sub?: string;
    dub?: string;
  };
  updated_at?: string;
}

export interface AnimeSeriesDetail {
  anime: AnimeItem;
  episodes: Episode[];
}

export interface AnimeSeasonEntry {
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

export interface AniSkipInterval {
  startTime: number;
  endTime: number;
}

export interface AniSkipResult {
  interval: AniSkipInterval;
  skipType: 'op' | 'ed';
  skipId: string;
  episodeLength: number;
}

export interface AniSkipResponse {
  found: boolean;
  results?: AniSkipResult[];
  message?: string;
  statusCode?: number;
}

export interface Bookmark {
  animeId: number;
  title: string;
  poster: string;
  score?: string;
  totalEpisodes?: string;
  lastEpisodeWatched?: number;
  lastWatchedAt?: number;
  addedAt: number;
  status: 'watching' | 'plan_to_watch' | 'completed';
  isAdult?: boolean;
}

export interface PlayerSettings {
  autoPlay: boolean;
  autoSkipIntro: boolean;
  autoSkipOutro: boolean;
  hideSkipButtons?: boolean;
  autoNext: boolean;
  lightMode: boolean;
  preferredServer: string; // 'megaplay'
  autoServer: boolean;
  preferredAudio: 'sub' | 'dub';
}

export interface ContinueWatchingItem {
  animeId: number;
  title: string;
  poster: string;
  episodeNumber: number;
  episodeTitle?: string;
  totalEpisodes?: string;
  score?: string;
  currentTime: number;
  duration: number;
  updatedAt: number;
  isAdult?: boolean;
}

export interface ServerOption {
  id: string;
  name: string;
  description: string;
  getUrl: (episode: Episode, audio: 'sub' | 'dub') => string | null;
}

export interface PlayerControllerHandle {
  seekTo: (time: number) => void;
  skipIntro: () => void;
  skipOutro: () => void;
}
