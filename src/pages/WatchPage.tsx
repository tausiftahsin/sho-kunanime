import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { useNavigation } from '../context/NavigationContext';
import { useTheme } from '../context/ThemeContext';
import { AnimeSeriesDetail, AnimeItem, AnimeSeasonEntry, AniSkipResult, Episode, PlayerControllerHandle, PlayerSettings } from '../types/anime';
import {
  fetchSeriesDetail,
  fetchRecentAnime,
  fetchSpotlightAnime,
  fetchAnimeSeasons,
  fetchAnimeArtwork,
  fetchEpisodeMetadata,
  EpisodeMetaItem,
  fetchVerifiedSkipTimes,
  refreshEpisodeSource,
  resolveEpisodeDirectStream,
  resolveAniPmEpisode,
  resolveAniPmDirectStream,
  resolveReAnimeEpisode,
  resolveReAnimeDirectStream,
  ResolvedStreamData,
  AniPmResolveResult,
  AniPmStreamData,
  ReAnimeResolveResult,
  ReAnimeStreamData,
  ReAnimeServerEntry,
} from '../services/animeApi';
import {
  getPlayerSettings,
  savePlayerSettings,
  recordWatchHistory,
  getResumeTime,
  upsertContinueWatching,
  updateContinueWatchingProgress,
  isAnimeBookmarked,
  toggleBookmark,
  syncBookmarkAdultStatus,
  syncContinueWatchingAdultStatus,
} from '../services/storage';
import { PlayerToolbar } from '../components/PlayerToolbar';
import { ServerSelector } from '../components/ServerSelector';
import { SeasonSelector } from '../components/SeasonSelector';
import { EpisodeGrid } from '../components/EpisodeGrid';
import { AnimeCard } from '../components/AnimeCard';
import { HorizontalAnimeRow } from '../components/HorizontalAnimeRow';
import { AutoNextModal } from '../components/AutoNextModal';
import { CustomVideoPlayer } from '../components/CustomVideoPlayer';
import { ReAnimePlayer } from '../components/ReAnimePlayer';
import { AniPmPlayer } from '../components/AniPmPlayer';
import { AdultAgeGateModal } from '../components/AdultAgeGateModal';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';

interface WatchPageProps {
  seriesId: string | number;
  episodeNumber: string | number;
}

export const WatchPage: React.FC<WatchPageProps> = ({ seriesId, episodeNumber }) => {
  const {
    navigate,
    goBack,
    goBackFromWatch,
    goToWatch,
    goToAnime,
    consumeContinueWatchingBypass,
    isAdultConfirmed,
    confirmAdultGate,
  } = useNavigation();
  const { isLightMode } = useTheme();

  // State
  const [data, setData] = useState<AnimeSeriesDetail | null>(null);
  const [seasons, setSeasons] = useState<AnimeSeasonEntry[]>([]);
  const [discoverMore, setDiscoverMore] = useState<AnimeItem[]>([]);
  const [episodeMetaMap, setEpisodeMetaMap] = useState<Record<number, EpisodeMetaItem>>({});
  const [isTheaterMode, setIsTheaterMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Settings
  const [settings, setSettings] = useState<PlayerSettings>(() => getPlayerSettings());

  // Audio, Server, and Player Mode Selection
  const [audioMode, setAudioMode] = useState<'sub' | 'dub'>(() => settings.preferredAudio);
  const [selectedServer, setSelectedServer] = useState<string>('megaplay');
  const [playerMode, setPlayerMode] = useState<'hls' | 'original'>('hls');
  const [activeServer, setActiveServer] = useState<string>('megaplay');
  const [autoSwitchedFrom, setAutoSwitchedFrom] = useState<string | undefined>(undefined);
  const [failoverCount, setFailoverCount] = useState<number>(0);

  // Direct HLS stream resolution state (Megaplay)
  const [resolvedDirectStream, setResolvedDirectStream] = useState<ResolvedStreamData | null>(null);
  const [resolvingDirect, setResolvingDirect] = useState(false);
  const [resolutionError, setResolutionError] = useState<string | null>(null);
  const [megaplayReloadNonce, setMegaplayReloadNonce] = useState(0);

  // Official ReAnime embed & Direct HLS stream resolution state
  const [reanimeState, setReAnimeState] = useState<{
    loading: boolean;
    result: ReAnimeResolveResult | null;
    error: string | null;
  }>({
    loading: false,
    result: null,
    error: null,
  });
  const [reanimeDirectStream, setReAnimeDirectStream] = useState<ReAnimeStreamData | null>(null);
  const [resolvingReAnimeDirect, setResolvingReAnimeDirect] = useState(false);
  const [reanimeDirectError, setReAnimeDirectError] = useState<string | null>(null);
  const [reanimeServerName, setReAnimeServerName] = useState<string>('HD-2');
  const [reanimeReloadNonce, setReAnimeReloadNonce] = useState(0);

  // Official ani.pm embed & Direct HLS stream resolution state
  const [aniPmState, setAniPmState] = useState<{
    loading: boolean;
    result: AniPmResolveResult | null;
    error: string | null;
  }>({
    loading: false,
    result: null,
    error: null,
  });
  const [aniPmDirectStream, setAniPmDirectStream] = useState<AniPmStreamData | null>(null);
  const [resolvingAniPmDirect, setResolvingAniPmDirect] = useState(false);
  const [aniPmDirectError, setAniPmDirectError] = useState<string | null>(null);
  const [aniPmReloadNonce, setAniPmReloadNonce] = useState(0);

  // Current playback time & duration tracker for failover restoration and Continue Watching
  const playbackTimeRef = useRef<number>(0);
  const playbackDurationRef = useRef<number>(0);
  const lastSavedProgressAtRef = useRef<number>(0);
  const activePlayerControllerRef = useRef<PlayerControllerHandle | null>(null);
  const directSeekRef = useRef<{ seekTo: (time: number) => void } | null>(null);

  // Skip Times
  const [skipData, setSkipData] = useState<{
    loading: boolean;
    op?: AniSkipResult;
    ed?: AniSkipResult;
    checked: boolean;
  }>({
    loading: false,
    checked: false,
  });

  // Modals & Notifications
  const [showAutoNextModal, setShowAutoNextModal] = useState(false);
  const [refreshingSource, setRefreshingSource] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [ageConfirmed, setAgeConfirmed] = useState<boolean>(
    () => consumeContinueWatchingBypass(seriesId) || isAdultConfirmed(seriesId)
  );
  const prevSeriesIdForAgeRef = useRef(seriesId);
  const [statusToast, setStatusToast] = useState<{ text: string; type: 'success' | 'info' | 'error' } | null>(null);

  const showToast = (text: string, type: 'success' | 'info' | 'error' = 'info', duration = 3500) => {
    setStatusToast({ text, type });
    setTimeout(() => {
      setStatusToast((prev) => (prev?.text === text ? null : prev));
    }, duration);
  };

  // Parse current episode
  const currentEpNum = Number(episodeNumber) || 1;

  // Restore saved playback position whenever series or episode changes
  useEffect(() => {
    const savedTime = getResumeTime(Number(seriesId), currentEpNum);
    playbackTimeRef.current = savedTime;
    playbackDurationRef.current = 0;
    lastSavedProgressAtRef.current = 0;
  }, [seriesId, currentEpNum]);

  // Load series data
  useEffect(() => {
    let isCancelled = false;

    const loadSeries = async () => {
      setLoading(true);
      setError(null);
      setFailoverCount(0);
      setAutoSwitchedFrom(undefined);
      try {
        const detail = await fetchSeriesDetail(seriesId);
        if (!isCancelled) {
          setData(detail);
          setIsSaved(isAnimeBookmarked(detail.anime.id));
          if (detail.anime.is_adult) {
            syncBookmarkAdultStatus(detail.anime.id, true);
            syncContinueWatchingAdultStatus(detail.anime.id, true);
          }
          setLoading(false);
        }

        // Fetch many anime for Discover More in the background without blocking player/seasons render
        Promise.allSettled([
          fetchRecentAnime(1, 24),
          fetchRecentAnime(2, 24),
          fetchSpotlightAnime(),
        ])
          .then((results) => {
            if (isCancelled) return;
            const seen = new Set<number>([Number(seriesId)]);
            const combined: AnimeItem[] = [];
            for (const res of results) {
              if (res.status !== 'fulfilled') continue;
              const items = Array.isArray(res.value) ? res.value : res.value?.data || [];
              for (const item of items) {
                if (item?.id && !seen.has(item.id)) {
                  seen.add(item.id);
                  combined.push(item);
                }
              }
            }
            setDiscoverMore(combined.slice(0, 36));
          })
          .catch(() => {
            // Non-fatal
          });
      } catch (err: unknown) {
        if (!isCancelled) {
          setError(err instanceof Error ? err.message : 'Failed to retrieve anime data');
          setLoading(false);
        }
      }
    };

    loadSeries();
    return () => {
      isCancelled = true;
    };
  }, [seriesId, currentEpNum]);

  // Reset 18+ age confirmation when navigating to a new series (unless entered via Continue Watching or confirmed in this flow)
  useEffect(() => {
    if (prevSeriesIdForAgeRef.current !== seriesId) {
      prevSeriesIdForAgeRef.current = seriesId;
      setAgeConfirmed(consumeContinueWatchingBypass(seriesId) || isAdultConfirmed(seriesId));
    }
  }, [seriesId, consumeContinueWatchingBypass, isAdultConfirmed]);

  // Reset seasons when navigating to a different series ID
  useEffect(() => {
    setSeasons([]);
  }, [seriesId]);

  // Hydrate real-time artwork + server-verified adult status on WatchPage
  useEffect(() => {
    const animeMeta = data?.anime;
    if (!animeMeta?.id) return;
    const controller = new AbortController();
    fetchAnimeArtwork({
      id: animeMeta.id,
      title: animeMeta.title,
      alternative: animeMeta.alternative,
      aniId: animeMeta.ani_id,
      malId: animeMeta.mal_id,
      year: animeMeta.year,
      signal: controller.signal,
    })
      .then((art) => {
        if (controller.signal.aborted || !art) return;
        const verifiedAdult = Boolean(animeMeta.is_adult) || Boolean(art.is_adult);
        syncBookmarkAdultStatus(animeMeta.id, verifiedAdult);
        syncContinueWatchingAdultStatus(animeMeta.id, verifiedAdult);
        setData((prev) => {
          if (!prev || prev.anime.id !== animeMeta.id) return prev;
          return {
            ...prev,
            anime: {
              ...prev.anime,
              ani_id: art.ani_id || prev.anime.ani_id,
              mal_id: art.mal_id || prev.anime.mal_id,
              clean_title: art.clean_title || prev.anime.clean_title,
              clear_logo: art.clear_logo || prev.anime.clear_logo,
              poster: art.poster || prev.anime.poster,
              is_adult: Boolean(prev.anime.is_adult) || Boolean(art.is_adult),
            },
          };
        });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [data?.anime?.id]);

  // Load franchise seasons/sequels once series metadata is ready
  useEffect(() => {
    const animeMeta = data?.anime;
    if (!animeMeta?.id) return;

    const controller = new AbortController();
    fetchAnimeSeasons({
      animeId: animeMeta.id,
      title: animeMeta.title,
      alternative: animeMeta.alternative,
      aniId: animeMeta.ani_id,
      malId: animeMeta.mal_id,
      year: animeMeta.year,
      signal: controller.signal,
    })
      .then((list) => {
        if (!controller.signal.aborted) {
          setSeasons(list);
        }
      })
      .catch(() => {
        // Non-fatal
      });

    return () => {
      controller.abort();
    };
  }, [data?.anime?.id, data?.anime?.title, data?.anime?.alternative, data?.anime?.ani_id, data?.anime?.mal_id, data?.anime?.year]);

  const currentSeasonEntry = useMemo(
    () => seasons.find((s) => s.isCurrent || s.animeId === data?.anime?.id),
    [seasons, data?.anime?.id]
  );

  // Fetch rich episode thumbnails & descriptions when total episodes <= 20
  useEffect(() => {
    setEpisodeMetaMap({});
  }, [seriesId]);

  useEffect(() => {
    const animeMeta = data?.anime;
    const rawCount = data?.episodes?.length || 0;
    if (!animeMeta?.id || rawCount === 0 || rawCount > 20) return;

    const controller = new AbortController();
    fetchEpisodeMetadata({
      aniId: animeMeta.ani_id,
      malId: animeMeta.mal_id,
      title: animeMeta.clean_title || animeMeta.title,
      signal: controller.signal,
    })
      .then((map) => {
        if (!controller.signal.aborted && map) {
          setEpisodeMetaMap(map);
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, [data?.anime?.id, data?.anime?.ani_id, data?.anime?.mal_id, data?.anime?.clean_title, data?.anime?.title, data?.episodes?.length]);

  // Fallback episode list if AniKoto catalog has 0 episodes & merge rich metadata for <= 20 episodes
  const effectiveEpisodes = useMemo<Episode[]>(() => {
    if (!data) return [];
    const baseList: Episode[] =
      data.episodes && data.episodes.length > 0
        ? data.episodes
        : Array.from(
            { length: Math.min(Math.max(1, parseInt(String(data.anime.episodes || '1'), 10) || 1), 24) },
            (_, idx) => ({
              id: idx + 1,
              title: `Episode ${idx + 1}`,
              number: idx + 1,
              embed_url: {},
            })
          );

    if (baseList.length > 20 || Object.keys(episodeMetaMap).length === 0) {
      return baseList;
    }

    return baseList.map((ep) => {
      const meta = episodeMetaMap[ep.number];
      if (!meta) return ep;
      const isGenericTitle = !ep.title || /^Episode\s+\d+$/i.test(ep.title.trim());
      return {
        ...ep,
        title: isGenericTitle && meta.title ? meta.title : ep.title,
        description: meta.description || ep.description,
        thumbnail: meta.thumbnail || ep.thumbnail,
        airDate: meta.airDate || ep.airDate,
      };
    });
  }, [data, episodeMetaMap]);

  // Current episode object
  const currentEpisode = useMemo(() => {
    if (effectiveEpisodes.length === 0) return null;
    return effectiveEpisodes.find((ep) => ep.number === currentEpNum) || effectiveEpisodes[0] || null;
  }, [effectiveEpisodes, currentEpNum]);

  // Record watch history & Continue Watching entry only after any 18+ gate is confirmed
  useEffect(() => {
    if (data && currentEpisode && (!data.anime.is_adult || ageConfirmed)) {
      recordWatchHistory(data.anime.id, currentEpNum);
      upsertContinueWatching({
        animeId: data.anime.id,
        title: data.anime.title,
        poster: data.anime.poster,
        episodeNumber: currentEpNum,
        episodeTitle: currentEpisode.title,
        totalEpisodes: data.anime.episodes,
        score: data.anime.score,
        currentTime: playbackTimeRef.current,
        duration: playbackDurationRef.current,
        isAdult: Boolean(data.anime.is_adult),
      });
    }
  }, [data, currentEpisode, currentEpNum, ageConfirmed]);

  // Flush exact playback timestamp on page hide or component unmount
  useEffect(() => {
    const flushProgress = () => {
      if (data?.anime && playbackTimeRef.current > 0) {
        updateContinueWatchingProgress(
          data.anime.id,
          currentEpNum,
          playbackTimeRef.current,
          playbackDurationRef.current
        );
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushProgress();
      }
    };

    window.addEventListener('pagehide', flushProgress);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushProgress);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      flushProgress();
    };
  }, [data?.anime, currentEpNum]);

  // Load AniSkip verified skip times for current episode
  useEffect(() => {
    let isCancelled = false;
    if (!data?.anime || !currentEpNum) return;

    const malId = data.anime.mal_id;
    setSkipData({ loading: true, checked: false });

    fetchVerifiedSkipTimes(malId, currentEpNum)
      .then((res) => {
        if (isCancelled) return;
        if (res.found && res.results) {
          const op = res.results.find((r) => r.skipType === 'op');
          const ed = res.results.find((r) => r.skipType === 'ed');
          setSkipData({
            loading: false,
            op,
            ed,
            checked: true,
          });
        } else {
          setSkipData({
            loading: false,
            checked: true,
          });
        }
      })
      .catch(() => {
        if (!isCancelled) {
          setSkipData({ loading: false, checked: true });
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [data?.anime, currentEpNum]);

  // Settings update handler
  const handleUpdateSettings = (updates: Partial<PlayerSettings>) => {
    const updated = savePlayerSettings(updates);
    setSettings(updated);
  };

  // Check if Dub is available for current episode on active server
  const hasDub = useMemo(() => {
    if (selectedServer === 'reanime') {
      if (playerMode === 'hls' && reanimeDirectStream?.available) {
        return !!reanimeDirectStream.dubAvailable;
      }
      if (reanimeState.result?.available) {
        return !!reanimeState.result.dubAvailable;
      }
      return !!currentEpisode?.embed_url?.dub;
    }
    if (selectedServer === 'anipm') {
      if (playerMode === 'hls' && aniPmDirectStream?.available) {
        return !!aniPmDirectStream.dubAvailable;
      }
      if (aniPmState.result?.available) {
        return !!aniPmState.result.dubAvailable;
      }
      return !!currentEpisode?.embed_url?.dub;
    }
    if (!currentEpisode) return false;
    return !!currentEpisode.embed_url?.dub;
  }, [
    selectedServer,
    playerMode,
    reanimeDirectStream,
    reanimeState.result,
    aniPmDirectStream,
    aniPmState.result,
    currentEpisode,
  ]);

  // Fallback to SUB if DUB requested but unavailable
  useEffect(() => {
    if (selectedServer === 'reanime' && (playerMode === 'hls' ? resolvingReAnimeDirect : reanimeState.loading)) return;
    if (selectedServer === 'anipm' && (playerMode === 'hls' ? resolvingAniPmDirect : aniPmState.loading)) return;
    if (audioMode === 'dub' && !hasDub && currentEpisode) {
      setAudioMode('sub');
    }
  }, [
    audioMode,
    hasDub,
    currentEpisode,
    selectedServer,
    playerMode,
    resolvingReAnimeDirect,
    reanimeState.loading,
    resolvingAniPmDirect,
    aniPmState.loading,
  ]);

  // Server switching helper:
  // - Megaplay uses Custom HTML5 HLS Player only
  // - ani.pm supports both C (Custom HTML5 HLS) and O (Original Player)
  const handleSelectServer = useCallback((serverId: string) => {
    setSelectedServer(serverId);
    if (serverId === 'megaplay') {
      setPlayerMode('hls');
    }
  }, []);

  // Determine effective active server when selectedServer changes
  useEffect(() => {
    setActiveServer(selectedServer);
    setAutoSwitchedFrom(undefined);
    setFailoverCount(0);
  }, [selectedServer]);

  // Raw embed URL from AniKoto API for this episode (Megaplay)
  const rawEmbedUrl = useMemo(() => {
    if (!currentEpisode) return '';
    const audio = audioMode === 'dub' && hasDub ? 'dub' : 'sub';
    return currentEpisode.embed_url?.[audio] || currentEpisode.embed_url?.sub || currentEpisode.embed_url?.dub || '';
  }, [currentEpisode, audioMode, hasDub]);

  // If Server-1 has no embed URL at all for this anime/episode, automatically switch to Server-3
  useEffect(() => {
    if (!loading && data && currentEpisode && !rawEmbedUrl && selectedServer === 'megaplay') {
      setSelectedServer('anipm');
      setPlayerMode('hls');
      setAutoSwitchedFrom('Server-1 (No Source)');
    }
  }, [loading, data, currentEpisode, rawEmbedUrl, selectedServer]);

  // Resolve direct HLS stream whenever raw embed URL changes AND Megaplay + Direct HLS mode is active
  useEffect(() => {
    let isCancelled = false;
    if (selectedServer !== 'megaplay' || playerMode !== 'hls' || !rawEmbedUrl) {
      if (!rawEmbedUrl) {
        setResolvedDirectStream(null);
      }
      setResolvingDirect(false);
      return;
    }

    setResolvingDirect(true);
    setResolutionError(null);

    resolveEpisodeDirectStream(rawEmbedUrl)
      .then((res) => {
        if (!isCancelled) {
          setResolvedDirectStream(res);
          setResolvingDirect(false);
        }
      })
      .catch((err) => {
        if (!isCancelled) {
          console.warn('Direct stream resolution fell back:', err.message);
          setResolutionError(err?.message || 'Resolution error');
          setResolvingDirect(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [selectedServer, playerMode, rawEmbedUrl]);

  // Resolve official ReAnime embed when selectedServer === 'reanime' && playerMode === 'original'
  useEffect(() => {
    if (selectedServer !== 'reanime' || playerMode !== 'original' || !data?.anime || !currentEpNum) {
      return;
    }

    const controller = new AbortController();
    setReAnimeState({ loading: true, result: null, error: null });

    resolveReAnimeEpisode({
      anilistId: data.anime.ani_id,
      malId: data.anime.mal_id,
      title: data.anime.title,
      alternative: data.anime.alternative,
      year: data.anime.year,
      episode: currentEpNum,
      lang: audioMode,
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) {
          setReAnimeState({ loading: false, result, error: null });
          if (result.servers?.length > 0) {
            setReAnimeServerName((prev) => {
              const exists = result.servers.some((s) => s.serverName === prev);
              return exists ? prev : result.selectedServer || result.servers[0].serverName;
            });
          }
        }
      })
      .catch((err: any) => {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        setReAnimeState({
          loading: false,
          result: null,
          error: err?.message || 'Unable to connect to Server-2',
        });
      });

    return () => {
      controller.abort();
    };
  }, [selectedServer, playerMode, data?.anime, currentEpNum, audioMode, reanimeReloadNonce]);

  // Resolve direct HLS stream for ReAnime when selectedServer === 'reanime' && playerMode === 'hls'
  useEffect(() => {
    if (selectedServer !== 'reanime' || playerMode !== 'hls' || !data?.anime || !currentEpNum) {
      setResolvingReAnimeDirect(false);
      if (selectedServer !== 'reanime') {
        setReAnimeDirectStream(null);
        setReAnimeDirectError(null);
      }
      return;
    }

    const controller = new AbortController();
    setResolvingReAnimeDirect(true);
    setReAnimeDirectError(null);
    setReAnimeDirectStream(null);

    resolveReAnimeDirectStream({
      anilistId: data.anime.ani_id,
      malId: data.anime.mal_id,
      title: data.anime.title,
      alternative: data.anime.alternative,
      year: data.anime.year,
      episode: currentEpNum,
      lang: audioMode,
      server: reanimeServerName,
      signal: controller.signal,
    })
      .then((stream) => {
        if (!controller.signal.aborted) {
          setReAnimeDirectStream(stream);
          setResolvingReAnimeDirect(false);
          if (stream.servers?.length > 0) {
            setReAnimeServerName((prev) => {
              const exists = stream.servers.some((s) => s.serverName === prev);
              return exists ? prev : stream.serverName || stream.servers[0].serverName;
            });
          }
          if (!stream.available && stream.useOriginalPlayer) {
            setPlayerMode('original');
            showToast('Switched Server-2 to Original Player (O) for direct playback.', 'info', 3000);
          }
        }
      })
      .catch((err: any) => {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        setReAnimeDirectError(err?.message || 'Failed to resolve Server-2 Custom HLS stream');
        setResolvingReAnimeDirect(false);
      });

    return () => {
      controller.abort();
    };
  }, [selectedServer, playerMode, data?.anime, currentEpNum, audioMode, reanimeServerName, reanimeReloadNonce]);

  const reanimeMirrors: ReAnimeServerEntry[] = useMemo(() => {
    if (playerMode === 'hls' && reanimeDirectStream?.servers?.length) {
      return reanimeDirectStream.servers;
    }
    if (reanimeState.result?.servers?.length) {
      return reanimeState.result.servers;
    }
    if (reanimeDirectStream?.servers?.length) {
      return reanimeDirectStream.servers;
    }
    return [];
  }, [playerMode, reanimeDirectStream, reanimeState.result]);

  const selectedReAnimeEmbedUrl = useMemo(() => {
    const servers = reanimeState.result?.servers;
    if (!servers || servers.length === 0) return '';
    const lang = reanimeState.result?.effectiveLang || audioMode;
    const match = servers.find((s) => s.serverName === reanimeServerName) || servers[0];
    if (lang === 'dub') {
      return match.dubUrl || match.subUrl || '';
    }
    return match.subUrl || match.dubUrl || '';
  }, [reanimeState.result, reanimeServerName, audioMode]);

  // Resolve official ani.pm embed when selectedServer === 'anipm' && playerMode === 'original'
  useEffect(() => {
    if (selectedServer !== 'anipm' || playerMode !== 'original' || !data?.anime || !currentEpNum) {
      return;
    }

    const controller = new AbortController();
    setAniPmState({ loading: true, result: null, error: null });

    resolveAniPmEpisode({
      anilistId: data.anime.ani_id,
      malId: data.anime.mal_id,
      title: data.anime.title,
      alternative: data.anime.alternative,
      year: data.anime.year,
      episode: currentEpNum,
      lang: audioMode,
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) {
          setAniPmState({ loading: false, result, error: null });
        }
      })
      .catch((err: any) => {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        setAniPmState({
          loading: false,
          result: null,
          error: err?.message || 'Unable to connect to Server-3 API',
        });
      });

    return () => {
      controller.abort();
    };
  }, [selectedServer, playerMode, data?.anime, currentEpNum, audioMode, aniPmReloadNonce]);

  // Resolve direct ad-free HLS stream for Server-3 when selectedServer === 'anipm' && playerMode === 'hls'
  useEffect(() => {
    if (selectedServer !== 'anipm' || playerMode !== 'hls' || !data?.anime || !currentEpNum) {
      setResolvingAniPmDirect(false);
      if (selectedServer !== 'anipm') {
        setAniPmDirectStream(null);
        setAniPmDirectError(null);
      }
      return;
    }

    const controller = new AbortController();
    setResolvingAniPmDirect(true);
    setAniPmDirectError(null);
    setAniPmDirectStream(null);

    resolveAniPmDirectStream({
      anilistId: data.anime.ani_id,
      malId: data.anime.mal_id,
      title: data.anime.title,
      alternative: data.anime.alternative,
      year: data.anime.year,
      episode: currentEpNum,
      signal: controller.signal,
    })
      .then((stream) => {
        if (!controller.signal.aborted) {
          setAniPmDirectStream(stream);
          setResolvingAniPmDirect(false);
        }
      })
      .catch((err: any) => {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        setAniPmDirectError(err?.message || 'Failed to resolve Server-3 Custom HLS stream');
        setResolvingAniPmDirect(false);
      });

    return () => {
      controller.abort();
    };
  }, [selectedServer, playerMode, data?.anime, currentEpNum, aniPmReloadNonce]);

  // Merge AniSkip timestamps with provider-supplied chapter markers (Megaplay / ReAnime / ani.pm)
  const effectiveSkipData = useMemo(() => {
    const providerSkip =
      selectedServer === 'reanime'
        ? reanimeDirectStream
        : selectedServer === 'anipm'
          ? aniPmDirectStream
          : selectedServer === 'megaplay'
            ? resolvedDirectStream
            : null;

    const opFallback: AniSkipResult | undefined =
      !skipData.op && providerSkip?.intro && providerSkip.intro.end > providerSkip.intro.start
        ? {
            interval: {
              startTime: providerSkip.intro.start,
              endTime: providerSkip.intro.end,
            },
            skipType: 'op',
            skipId: 'provider-op',
            episodeLength: 0,
          }
        : undefined;

    const edFallback: AniSkipResult | undefined =
      !skipData.ed && providerSkip?.outro && providerSkip.outro.end > providerSkip.outro.start
        ? {
            interval: {
              startTime: providerSkip.outro.start,
              endTime: providerSkip.outro.end,
            },
            skipType: 'ed',
            skipId: 'provider-ed',
            episodeLength: 0,
          }
        : undefined;

    if (!opFallback && !edFallback) return skipData;
    return {
      ...skipData,
      checked: true,
      op: skipData.op || opFallback,
      ed: skipData.ed || edFallback,
    };
  }, [skipData, selectedServer, reanimeDirectStream, aniPmDirectStream, resolvedDirectStream]);

  // Refresh source state and handler for handling expired URLs or refreshing embeds
  const handleRefreshSource = useCallback(async () => {
    if (!data?.anime) return;

    if (selectedServer === 'reanime') {
      setRefreshingSource(true);
      try {
        if (playerMode === 'hls') {
          const stream = await resolveReAnimeDirectStream({
            anilistId: data.anime.ani_id,
            malId: data.anime.mal_id,
            title: data.anime.title,
            alternative: data.anime.alternative,
            year: data.anime.year,
            episode: currentEpNum,
            lang: audioMode,
            server: reanimeServerName,
          });
          setReAnimeDirectStream(stream);
          setReAnimeDirectError(null);
          setReAnimeReloadNonce((n) => n + 1);
          if (!stream.available && stream.useOriginalPlayer) {
            setPlayerMode('original');
            showToast('Switched Server-2 to Original Player (O) for direct playback.', 'info', 3000);
          } else {
            showToast(
              stream.available
                ? 'Reloaded Server-2 Custom HLS stream.'
                : stream.reason || 'Episode unavailable in Server-2 Custom Player.',
              stream.available ? 'success' : 'info'
            );
          }
        } else {
          const res = await resolveReAnimeEpisode({
            anilistId: data.anime.ani_id,
            malId: data.anime.mal_id,
            title: data.anime.title,
            alternative: data.anime.alternative,
            year: data.anime.year,
            episode: currentEpNum,
            lang: audioMode,
          });
          setReAnimeState({ loading: false, result: res, error: null });
          setReAnimeReloadNonce((n) => n + 1);
          showToast(
            res.available ? 'Reloaded Official Server-2 player.' : res.reason || 'Episode unavailable on Server-2.',
            res.available ? 'success' : 'info'
          );
        }
      } catch (err: any) {
        showToast(err?.message || 'Failed to contact Server-2.', 'error');
      } finally {
        setRefreshingSource(false);
      }
      return;
    }

    if (selectedServer === 'anipm') {
      setRefreshingSource(true);
      try {
        if (playerMode === 'hls') {
          const stream = await resolveAniPmDirectStream({
            anilistId: data.anime.ani_id,
            malId: data.anime.mal_id,
            title: data.anime.title,
            alternative: data.anime.alternative,
            year: data.anime.year,
            episode: currentEpNum,
          });
          setAniPmDirectStream(stream);
          setAniPmDirectError(null);
          setAniPmReloadNonce((n) => n + 1);
          showToast(
            stream.available
              ? 'Reloaded Server-3 Custom HLS stream.'
              : stream.reason || 'Episode unavailable in Server-3 Custom Player.',
            stream.available ? 'success' : 'info'
          );
        } else {
          const res = await resolveAniPmEpisode({
            anilistId: data.anime.ani_id,
            malId: data.anime.mal_id,
            title: data.anime.title,
            alternative: data.anime.alternative,
            year: data.anime.year,
            episode: currentEpNum,
            lang: audioMode,
          });
          setAniPmState({ loading: false, result: res, error: null });
          setAniPmReloadNonce((n) => n + 1);
          showToast(
            res.available ? 'Reloaded official Server-3 player.' : res.reason || 'Episode unavailable on Server-3.',
            res.available ? 'success' : 'info'
          );
        }
      } catch (err: any) {
        showToast(err?.message || 'Failed to contact Server-3.', 'error');
      } finally {
        setRefreshingSource(false);
      }
      return;
    }

    setRefreshingSource(true);
    try {
      const { detail } = await refreshEpisodeSource(data.anime.id, currentEpNum);
      setData(detail);
      setMegaplayReloadNonce((n) => n + 1);
      if (playerMode === 'hls' && rawEmbedUrl) {
        setResolvingDirect(true);
        const fresh = await resolveEpisodeDirectStream(rawEmbedUrl);
        setResolvedDirectStream(fresh);
      }
      showToast('Fresh stream source retrieved.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Failed to refresh stream source.', 'error');
    } finally {
      setRefreshingSource(false);
      setResolvingDirect(false);
    }
  }, [data?.anime, selectedServer, playerMode, currentEpNum, audioMode, reanimeServerName, rawEmbedUrl]);

  // Determine active Direct HLS stream URL (Server-1)
  const streamUrl = useMemo(() => {
    if (!currentEpisode || !data?.anime) return '';
    return resolvedDirectStream?.streamUrl || '';
  }, [currentEpisode, data?.anime, resolvedDirectStream]);

  // Automatic Server Failover handler
  const handleAutoServerFailover = useCallback(async () => {
    if (selectedServer === 'reanime' && playerMode === 'hls') {
      setPlayerMode('original');
      showToast('Switched Server-2 to Original Player (O) for direct playback.', 'info', 3000);
      return;
    }
    if (failoverCount === 0) {
      setFailoverCount(1);
      showToast('Player stall detected. Refreshing stream source...', 'info');
      await handleRefreshSource();
    } else {
      showToast('Playback stall detected. Try refreshing source or switching server.', 'error');
    }
  }, [selectedServer, playerMode, failoverCount, handleRefreshSource]);

  // Next / Previous episode calculation
  const episodeIndex = useMemo(() => {
    if (effectiveEpisodes.length === 0) return -1;
    return effectiveEpisodes.findIndex((ep) => ep.number === currentEpNum);
  }, [effectiveEpisodes, currentEpNum]);

  const prevEpisode = episodeIndex > 0 ? effectiveEpisodes[episodeIndex - 1] : null;
  const nextEpisode =
    episodeIndex >= 0 && episodeIndex < effectiveEpisodes.length - 1
      ? effectiveEpisodes[episodeIndex + 1]
      : null;

  // Navigate to next / previous episode
  const handleProceedNextEpisode = useCallback(() => {
    setShowAutoNextModal(false);
    if (nextEpisode && data) {
      goToWatch(data.anime.id, nextEpisode.number);
    }
  }, [nextEpisode, data, goToWatch]);

  const handleProceedPrevEpisode = useCallback(() => {
    setShowAutoNextModal(false);
    if (prevEpisode && data) {
      goToWatch(data.anime.id, prevEpisode.number);
    }
  }, [prevEpisode, data, goToWatch]);

  const handleToggleTheater = useCallback(() => {
    setIsTheaterMode((prev) => !prev);
  }, []);

  if (loading) {
    return (
      <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12 py-8 space-y-4 animate-pulse">
        <div className="w-48 h-6 bg-zinc-200 dark:bg-zinc-900 rounded" />
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px] gap-5 xl:gap-6 items-start">
          <div className="space-y-4">
            <div className="aspect-video w-full bg-zinc-200 dark:bg-zinc-900 rounded-2xl" />
            <div className="h-12 w-full bg-zinc-200 dark:bg-zinc-900 rounded-xl" />
          </div>
          <div className="h-[480px] w-full bg-zinc-200 dark:bg-zinc-900 rounded-xl" />
        </div>
      </div>
    );
  }

  if (error || !data || !currentEpisode) {
    return (
      <div className="w-full px-4 sm:px-6 lg:px-10 xl:px-12 py-20 text-center">
        <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-500 dark:text-red-400">
          <AlertTriangle className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-bold text-zinc-950 dark:text-white mb-2">Unable to Load Episode Stream</h2>
        <p className="text-zinc-600 dark:text-zinc-400 text-sm max-w-md mx-auto mb-6">
          {error || 'The requested episode was not found in the series catalog.'}
        </p>
        <div className="flex items-center justify-center gap-3">
          <button
            onClick={() => navigate('/home')}
            className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-xs rounded-xl cursor-pointer"
          >
            Return to Home
          </button>
        </div>
      </div>
    );
  }

  const { anime } = data;
  const isAgeBlocked = Boolean(anime.is_adult) && !ageConfirmed;

  const playerAndToolbarContent = (
    <>
      <div className="space-y-2">
        {/* Subtle Notification Toast */}
        {statusToast && (
          <div
            className={`p-2.5 rounded-xl text-xs flex items-center justify-between border transition-all ${
              statusToast.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-300'
                : statusToast.type === 'error'
                  ? 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-300'
                  : 'bg-blue-500/10 border-blue-500/30 text-blue-600 dark:text-blue-300'
            }`}
          >
            <span>{statusToast.text}</span>
            <button
              type="button"
              onClick={() => setStatusToast(null)}
              className="text-zinc-500 hover:text-zinc-950 dark:hover:text-white text-xs cursor-pointer ml-3"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Main Video Stage */}
        <div
          className={`relative w-full aspect-video rounded-lg sm:rounded-xl overflow-hidden bg-black shadow-2xl ring-1 group ${
            isTheaterMode ? 'max-h-[78vh] mx-auto' : ''
          } ${isLightMode ? 'ring-zinc-300' : 'ring-zinc-800/90'}`}
        >
          {isAgeBlocked ? (
            <div className="w-full h-full flex items-center justify-center bg-black text-zinc-400 text-xs">
              18+ Age Verification Required
            </div>
          ) : selectedServer === 'reanime' ? (
            playerMode === 'hls' ? (
              resolvingReAnimeDirect ? (
                <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-zinc-400">
                  <div className="w-10 h-10 border-3 border-emerald-500/20 border-t-emerald-400 rounded-full animate-spin mb-3" />
                  <p className="text-sm font-semibold text-white">Preparing Server-2 Custom HTML5 Player...</p>
                  <p className="text-xs text-zinc-400 mt-1">
                    Decrypting HD HLS stream &amp; VTT subtitles ({reanimeServerName})
                  </p>
                </div>
              ) : reanimeDirectStream?.available && reanimeDirectStream.streamUrl ? (
                <CustomVideoPlayer
                  key={`custom-reanime-${anime.id}-${currentEpisode.number}-${audioMode}-${reanimeServerName}-${reanimeReloadNonce}`}
                  animeId={anime.id}
                  src={reanimeDirectStream.streamUrl}
                  title={`${anime.title} - Episode ${currentEpisode.number} (Server-2)`}
                  poster={anime.poster}
                  initialTime={playbackTimeRef.current}
                  tracks={reanimeDirectStream.tracks}
                  preferredAudio={audioMode}
                  skipData={effectiveSkipData}
                  settings={settings}
                  onTimeUpdate={(t, dur) => {
                    playbackTimeRef.current = t;
                    if (dur > 0) playbackDurationRef.current = dur;
                    const now = Date.now();
                    if (now - lastSavedProgressAtRef.current >= 3000) {
                      lastSavedProgressAtRef.current = now;
                      updateContinueWatchingProgress(anime.id, currentEpNum, t, dur);
                    }
                  }}
                  onEnded={() => {
                    updateContinueWatchingProgress(
                      anime.id,
                      currentEpNum,
                      playbackDurationRef.current || playbackTimeRef.current,
                      playbackDurationRef.current
                    );
                    if (settings.autoNext && nextEpisode) {
                      setShowAutoNextModal(true);
                    }
                  }}
                  onError={handleAutoServerFailover}
                  onNextEpisode={nextEpisode ? handleProceedNextEpisode : undefined}
                  onPrevEpisode={prevEpisode ? handleProceedPrevEpisode : undefined}
                  hasNextEpisode={!!nextEpisode}
                  hasPrevEpisode={!!prevEpisode}
                  isTheaterMode={isTheaterMode}
                  onToggleTheater={handleToggleTheater}
                  controllerRef={directSeekRef}
                  isLightMode={isLightMode}
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-5 sm:p-6 text-center text-zinc-400">
                  <AlertTriangle className="w-10 h-10 text-amber-400 mb-2 shrink-0" />
                  <p className="text-sm font-semibold text-white">Server-2 Custom Player Unavailable</p>
                  <p className="text-xs mt-1 max-w-md mb-4 text-zinc-400 leading-relaxed">
                    {reanimeDirectError ||
                      reanimeDirectStream?.reason ||
                      'This episode mirror could not be decrypted in Custom mode. Try Original Server-2 (O) or another mirror.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPlayerMode('original')}
                      className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl cursor-pointer"
                    >
                      Play Original Server-2 (O)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectServer('anipm')}
                      className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white font-semibold text-xs rounded-xl cursor-pointer border border-zinc-800"
                    >
                      Switch to Server-3
                    </button>
                  </div>
                </div>
              )
            ) : reanimeState.loading ? (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-zinc-400">
                <div className="w-10 h-10 border-3 border-emerald-500/20 border-t-emerald-400 rounded-full animate-spin mb-3" />
                <p className="text-sm font-semibold text-white">Connecting to Official Server-2 Player...</p>
                <p className="text-xs text-zinc-400 mt-1">Matching anime ID &amp; checking Server-2 mirrors</p>
              </div>
            ) : reanimeState.result?.available && selectedReAnimeEmbedUrl ? (
              <ReAnimePlayer
                key={`reanime-player-${anime.id}-${currentEpisode.number}-${reanimeState.result.effectiveLang || audioMode}-${reanimeServerName}-${reanimeReloadNonce}`}
                embedUrl={selectedReAnimeEmbedUrl}
                title={`${anime.title} - Episode ${currentEpisode.number} (Server-2)`}
                lang={reanimeState.result.effectiveLang || audioMode}
                initialTime={playbackTimeRef.current}
                settings={settings}
                skipData={effectiveSkipData}
                onTimeUpdate={(t, dur) => {
                  playbackTimeRef.current = t;
                  if (dur > 0) playbackDurationRef.current = dur;
                  const now = Date.now();
                  if (now - lastSavedProgressAtRef.current >= 3000) {
                    lastSavedProgressAtRef.current = now;
                    updateContinueWatchingProgress(anime.id, currentEpNum, t, dur);
                  }
                }}
                onEnded={() => {
                  updateContinueWatchingProgress(
                    anime.id,
                    currentEpNum,
                    playbackDurationRef.current || playbackTimeRef.current,
                    playbackDurationRef.current
                  );
                  if (settings.autoNext && nextEpisode) {
                    setShowAutoNextModal(true);
                  }
                }}
                onNextEpisode={nextEpisode ? handleProceedNextEpisode : undefined}
                onPrevEpisode={prevEpisode ? handleProceedPrevEpisode : undefined}
                onToggleTheater={handleToggleTheater}
                onSwitchToCustom={() => setPlayerMode('hls')}
                onFallbackSwitchServer={() => handleSelectServer('megaplay')}
                controllerRef={activePlayerControllerRef}
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-zinc-400">
                <AlertTriangle className="w-10 h-10 text-amber-400 mb-2" />
                <p className="text-sm font-semibold text-white">Episode Unavailable on Server-2</p>
                <p className="text-xs mt-1 max-w-md mb-4 text-zinc-400">
                  {reanimeState.error ||
                    reanimeState.result?.reason ||
                    'This anime or episode could not be found in the Server-2 catalogue.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleRefreshSource}
                    className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl cursor-pointer flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Server-2</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlayerMode('hls')}
                    className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-emerald-400 font-semibold text-xs rounded-xl cursor-pointer border border-zinc-800"
                  >
                    Try Server-2 (C)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectServer('megaplay')}
                    className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white font-semibold text-xs rounded-xl cursor-pointer border border-zinc-800"
                  >
                    Switch to Server-1
                  </button>
                </div>
              </div>
            )
          ) : selectedServer === 'anipm' ? (
            playerMode === 'hls' ? (
              resolvingAniPmDirect ? (
                <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-zinc-400">
                  <div className="w-10 h-10 border-3 border-emerald-500/20 border-t-emerald-400 rounded-full animate-spin mb-3" />
                  <p className="text-sm font-semibold text-white">Preparing Server-3 Custom HTML5 Player...</p>
                  <p className="text-xs text-zinc-400 mt-1">
                    Loading multi-quality HLS stream &amp; English VTT subtitles
                  </p>
                </div>
              ) : aniPmDirectStream?.available && aniPmDirectStream.streamUrl ? (
                <CustomVideoPlayer
                  key={`custom-anipm-${anime.id}-${currentEpisode.number}-${aniPmReloadNonce}`}
                  animeId={anime.id}
                  src={aniPmDirectStream.streamUrl}
                  title={`${anime.title} - Episode ${currentEpisode.number} (Server-3)`}
                  poster={anime.poster}
                  initialTime={playbackTimeRef.current}
                  tracks={aniPmDirectStream.tracks}
                  preferredAudio={audioMode}
                  skipData={effectiveSkipData}
                  settings={settings}
                  onTimeUpdate={(t, dur) => {
                    playbackTimeRef.current = t;
                    if (dur > 0) playbackDurationRef.current = dur;
                    const now = Date.now();
                    if (now - lastSavedProgressAtRef.current >= 3000) {
                      lastSavedProgressAtRef.current = now;
                      updateContinueWatchingProgress(anime.id, currentEpNum, t, dur);
                    }
                  }}
                  onEnded={() => {
                    updateContinueWatchingProgress(
                      anime.id,
                      currentEpNum,
                      playbackDurationRef.current || playbackTimeRef.current,
                      playbackDurationRef.current
                    );
                    if (settings.autoNext && nextEpisode) {
                      setShowAutoNextModal(true);
                    }
                  }}
                  onError={handleAutoServerFailover}
                  onNextEpisode={nextEpisode ? handleProceedNextEpisode : undefined}
                  onPrevEpisode={prevEpisode ? handleProceedPrevEpisode : undefined}
                  hasNextEpisode={!!nextEpisode}
                  hasPrevEpisode={!!prevEpisode}
                  isTheaterMode={isTheaterMode}
                  onToggleTheater={handleToggleTheater}
                  controllerRef={directSeekRef}
                  isLightMode={isLightMode}
                />
              ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-5 sm:p-6 text-center text-zinc-400">
                    <AlertTriangle className="w-10 h-10 text-amber-400 mb-2 shrink-0" />
                    <p className="text-sm font-semibold text-white">Server-3 Custom Player Unavailable for This Episode</p>
                    <p className="text-xs mt-1 max-w-md mb-4 text-zinc-400 leading-relaxed">
                      {aniPmDirectError ||
                        aniPmDirectStream?.reason ||
                        'This episode is not indexed in Server-3 Custom Player. Switch to Original Server-3 (O) or another server.'}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPlayerMode('original')}
                        className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl cursor-pointer"
                      >
                        Play Original Server-3 (O)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectServer('megaplay')}
                        className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white font-semibold text-xs rounded-xl cursor-pointer border border-zinc-800"
                      >
                        Switch to Server-1
                      </button>
                    </div>
                  </div>
                )
              ) : aniPmState.loading ? (
                <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-zinc-400">
                  <div className="w-10 h-10 border-3 border-emerald-500/20 border-t-emerald-400 rounded-full animate-spin mb-3" />
                  <p className="text-sm font-semibold text-white">Connecting to Official Server-3 Player...</p>
                  <p className="text-xs text-zinc-400 mt-1">Matching anime ID &amp; checking episode availability</p>
                </div>
              ) : aniPmState.result?.available && (aniPmState.result.anilistId || aniPmState.result.malId) ? (
                /* Official Server-3 Embedded Player */
                <AniPmPlayer
                  key={`anipm-player-${anime.id}-${currentEpisode.number}-${aniPmState.result.effectiveLang || audioMode}-${aniPmState.result.anilistId || aniPmState.result.malId}-${aniPmReloadNonce}`}
                  anilistId={aniPmState.result.anilistId}
                  malId={aniPmState.result.malId || anime.mal_id}
                  episodeNumber={currentEpisode.number}
                  lang={aniPmState.result.effectiveLang || audioMode}
                  title={`${anime.title} - Episode ${currentEpisode.number}`}
                  initialTime={playbackTimeRef.current}
                  settings={settings}
                  skipData={effectiveSkipData}
                  directEmbedUrl={
                    aniPmState.result.embedUrls?.[aniPmState.result.effectiveLang || audioMode] ||
                    aniPmState.result.embedUrls?.sub
                  }
                  onTimeUpdate={(t, dur) => {
                    playbackTimeRef.current = t;
                    if (dur > 0) playbackDurationRef.current = dur;
                    const now = Date.now();
                    if (now - lastSavedProgressAtRef.current >= 3000) {
                      lastSavedProgressAtRef.current = now;
                      updateContinueWatchingProgress(anime.id, currentEpNum, t, dur);
                    }
                  }}
                  onEnded={() => {
                    updateContinueWatchingProgress(
                      anime.id,
                      currentEpNum,
                      playbackDurationRef.current || playbackTimeRef.current,
                      playbackDurationRef.current
                    );
                    if (settings.autoNext && nextEpisode) {
                      setShowAutoNextModal(true);
                    }
                  }}
                  onLanguageChange={(newLang) => {
                    if (newLang !== audioMode) {
                      setAudioMode(newLang);
                    }
                  }}
                  onFallbackSwitchServer={() => handleSelectServer('megaplay')}
                  controllerRef={activePlayerControllerRef}
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-zinc-400">
                  <AlertTriangle className="w-10 h-10 text-amber-400 mb-2" />
                  <p className="text-sm font-semibold text-white">Episode Unavailable on Server-3</p>
                  <p className="text-xs mt-1 max-w-md mb-4 text-zinc-400">
                    {aniPmState.error ||
                      aniPmState.result?.reason ||
                      'This anime or episode could not be found in the Server-3 catalogue.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleRefreshSource}
                      className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl cursor-pointer flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Server-3</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectServer('megaplay')}
                      className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white font-semibold text-xs rounded-xl cursor-pointer border border-zinc-800"
                    >
                      Switch to Server-1
                    </button>
                  </div>
                </div>
              )
            ) : resolvingDirect ? (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-zinc-400">
                <div className="w-10 h-10 border-3 border-emerald-500/20 border-t-emerald-400 rounded-full animate-spin mb-3" />
                <p className="text-sm font-semibold text-white">Preparing High-Definition Stream...</p>
                <p className="text-xs text-zinc-400 mt-1">Connecting to AniKoto video cluster</p>
              </div>
            ) : streamUrl ? (
              /* Custom HTML5 + HLS Video Player (Megaplay Direct HLS) */
              <CustomVideoPlayer
                key={`custom-player-${anime.id}-${currentEpisode.number}-${activeServer}-${audioMode}-${megaplayReloadNonce}`}
                animeId={anime.id}
                src={streamUrl}
                title={`${anime.title} - Episode ${currentEpisode.number}`}
                poster={anime.poster}
                initialTime={playbackTimeRef.current}
                tracks={resolvedDirectStream?.tracks}
                preferredAudio={audioMode}
                skipData={effectiveSkipData}
                settings={settings}
                onTimeUpdate={(t, dur) => {
                  playbackTimeRef.current = t;
                  if (dur > 0) playbackDurationRef.current = dur;
                  const now = Date.now();
                  if (now - lastSavedProgressAtRef.current >= 3000) {
                    lastSavedProgressAtRef.current = now;
                    updateContinueWatchingProgress(anime.id, currentEpNum, t, dur);
                  }
                }}
                onEnded={() => {
                  updateContinueWatchingProgress(
                    anime.id,
                    currentEpNum,
                    playbackDurationRef.current || playbackTimeRef.current,
                    playbackDurationRef.current
                  );
                  if (settings.autoNext && nextEpisode) {
                    setShowAutoNextModal(true);
                  }
                }}
                onError={handleAutoServerFailover}
                onNextEpisode={nextEpisode ? handleProceedNextEpisode : undefined}
                onPrevEpisode={prevEpisode ? handleProceedPrevEpisode : undefined}
                hasNextEpisode={!!nextEpisode}
                hasPrevEpisode={!!prevEpisode}
                isTheaterMode={isTheaterMode}
                onToggleTheater={handleToggleTheater}
                controllerRef={directSeekRef}
                isLightMode={isLightMode}
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-zinc-400">
                <AlertTriangle className="w-10 h-10 text-amber-400 mb-2" />
                <p className="text-sm font-semibold text-white">Stream Currently Unavailable</p>
                <p className="text-xs mt-1 max-w-sm mb-4">
                  {resolutionError || 'No direct stream source was returned for this episode. Try refreshing the source token.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleRefreshSource}
                    className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl cursor-pointer flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Refresh Source</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedServer('anipm');
                      setPlayerMode('hls');
                    }}
                    className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-emerald-400 font-semibold text-xs rounded-xl cursor-pointer border border-zinc-800"
                  >
                    Switch to Server-3
                  </button>
                </div>
              </div>
            )}
      </div>

      {/* ORDER 3: Compact control toolbar directly UNDER the player */}
      <PlayerToolbar
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        skipData={effectiveSkipData}
        episodeNumber={currentEpisode.number}
        hasMultipleEpisodes={effectiveEpisodes.length > 1}
        hasNextEpisode={!!nextEpisode}
        isSaved={isSaved}
        onToggleSave={() => {
          const nextSaved = toggleBookmark({
            animeId: anime.id,
            title: anime.title,
            poster: anime.poster,
            score: anime.score,
            totalEpisodes: anime.episodes,
            lastEpisodeWatched: currentEpNum,
            status: 'watching',
            isAdult: Boolean(anime.is_adult),
          });
          setIsSaved(nextSaved);
          showToast(nextSaved ? 'Saved to Watchlist.' : 'Removed from Watchlist.', 'success', 2200);
        }}
        onNotify={(msg) => showToast(msg, 'info', 2000)}
        onTriggerSkipOp={() => {
          const isDirectHls =
            (selectedServer === 'megaplay' || selectedServer === 'reanime' || selectedServer === 'anipm') &&
            playerMode === 'hls';
          if (isDirectHls) {
            if (effectiveSkipData.op) {
              directSeekRef.current?.seekTo(effectiveSkipData.op.interval.endTime);
            } else {
              directSeekRef.current?.seekTo((playbackTimeRef.current || 0) + 85);
            }
          } else {
            activePlayerControllerRef.current?.skipIntro();
          }
        }}
        onTriggerSkipEd={() => {
          const isDirectHls =
            (selectedServer === 'megaplay' || selectedServer === 'reanime' || selectedServer === 'anipm') &&
            playerMode === 'hls';
          if (isDirectHls) {
            if (effectiveSkipData.ed) {
              const dur = playbackDurationRef.current || 0;
              const target =
                dur > 5
                  ? Math.min(effectiveSkipData.ed.interval.endTime, Math.max(0, dur - 1))
                  : effectiveSkipData.ed.interval.endTime;
              directSeekRef.current?.seekTo(target);
            } else if (playbackDurationRef.current > 10) {
              directSeekRef.current?.seekTo(Math.max(0, playbackDurationRef.current - 2));
            } else {
              directSeekRef.current?.seekTo((playbackTimeRef.current || 0) + 85);
            }
          } else {
            activePlayerControllerRef.current?.skipOutro();
          }
        }}
        isLightMode={isLightMode}
        showShortcutsHelp={playerMode === 'hls'}
        showSkipVisibilityToggle={playerMode === 'hls'}
      />
      </div>
    </>
  );

  return (
    <div
      className={`min-h-screen transition-colors duration-200 relative ${
        isLightMode ? 'bg-white text-zinc-950' : 'bg-black text-zinc-100'
      }`}
    >
      {isAgeBlocked && (
        <AdultAgeGateModal
          title={anime.clean_title || anime.title}
          onConfirmYes={() => {
            confirmAdultGate(seriesId);
            confirmAdultGate(anime.id);
            setAgeConfirmed(true);
          }}
          onDeclineNo={goBack}
        />
      )}

      <div
        className={`w-full px-3 sm:px-6 lg:px-10 xl:px-12 py-5 sm:py-6 space-y-5 sm:space-y-6 ${
          isAgeBlocked ? 'blur-lg pointer-events-none select-none opacity-30' : ''
        }`}
      >
        {/* ORDER 1: Anime title, episode title, back navigation, and right-aligned 18+ badge */}
        <div className={`flex items-center justify-between gap-3 pb-2 border-b ${isLightMode ? 'border-zinc-200' : 'border-zinc-800/80'}`}>
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              onClick={() => goBackFromWatch(anime.id)}
              className={`p-2 rounded-xl transition-colors cursor-pointer shrink-0 ${
                isLightMode
                  ? 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-200'
                  : 'bg-[#09090b] hover:bg-zinc-900 text-zinc-200 border border-zinc-800'
              }`}
              aria-label="Go back"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h1
                  onClick={() => goToAnime(anime.id)}
                  className={`text-sm sm:text-base font-bold truncate hover:text-emerald-500 transition-colors cursor-pointer ${
                    isLightMode ? 'text-zinc-950' : 'text-white'
                  }`}
                  title={anime.title}
                >
                  {anime.clean_title || anime.title}
                </h1>
                <span className="text-zinc-500 shrink-0">·</span>
                <span className="text-xs font-mono font-bold text-emerald-500 dark:text-emerald-400 tabular-nums shrink-0">
                  Ep {currentEpisode.number}
                </span>
              </div>
              <p className={`text-xs truncate ${isLightMode ? 'text-zinc-600' : 'text-zinc-400'}`}>
                {currentEpisode.title || `Episode ${currentEpisode.number}`}
              </p>
            </div>
          </div>

          {anime.is_adult && (
            <span
              title="18+ Mature / Ecchi Content"
              className="px-2 py-1 rounded-md bg-red-600 text-white border border-red-300/40 font-mono font-extrabold text-[11px] leading-none shrink-0 shadow-md"
            >
              18+
            </span>
          )}
        </div>

        {/* Theater Mode: full-width Player + Toolbar above 2-column workspace */}
        {isTheaterMode && (
          <div className="space-y-3">
            {playerAndToolbarContent}
          </div>
        )}

        {/* MAIN WORKSPACE: Player & Controls (Left) & Episodes Panel (Right Sidebar on Desktop) */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px] gap-5 xl:gap-6 items-start">
          {/* Left Column */}
          <div className="min-w-0 space-y-5 sm:space-y-6">
            {!isTheaterMode && playerAndToolbarContent}

            {/* ORDER 4: Episode information and previous/next navigation */}
            <div
              className={`w-full rounded-xl p-4 border flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                isLightMode ? 'bg-white border-zinc-200' : 'bg-[#09090b] border-zinc-800/90'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-bold text-emerald-500 dark:text-emerald-400 uppercase tracking-wider">
                    Now Watching
                  </span>
                  <span className="text-zinc-500">·</span>
                  <span className={`text-xs ${isLightMode ? 'text-zinc-600' : 'text-zinc-400'}`}>
                    {currentSeasonEntry?.seasonLabel
                      ? currentEpisode.jp_title
                        ? `${currentSeasonEntry.seasonLabel} · ${currentEpisode.jp_title}`
                        : currentSeasonEntry.seasonLabel
                      : currentEpisode.jp_title || 'Season 1'}
                  </span>
                </div>
                <h2 className={`text-base font-bold tracking-tight ${isLightMode ? 'text-zinc-950' : 'text-white'}`}>
                  Episode {currentEpisode.number}: {currentEpisode.title || 'Full Stream'}
                </h2>
              </div>

              {/* Previous / Next Navigation Buttons */}
              <div className="flex items-center gap-2 self-end sm:self-center">
                <button
                  disabled={!prevEpisode}
                  onClick={() => prevEpisode && goToWatch(anime.id, prevEpisode.number)}
                  className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border transition-all cursor-pointer ${
                    prevEpisode
                      ? isLightMode
                        ? 'bg-zinc-100 hover:bg-zinc-200 text-zinc-900 border-zinc-300 active:scale-95'
                        : 'bg-[#111111] hover:bg-zinc-900 text-zinc-200 border-zinc-800 active:scale-95'
                      : isLightMode
                        ? 'opacity-40 cursor-not-allowed bg-transparent border-zinc-200 text-zinc-400'
                        : 'opacity-40 cursor-not-allowed bg-transparent border-zinc-800 text-zinc-500'
                  }`}
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Prev Ep</span>
                </button>

                <button
                  disabled={!nextEpisode}
                  onClick={() => nextEpisode && goToWatch(anime.id, nextEpisode.number)}
                  className={`flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl transition-all cursor-pointer ${
                    nextEpisode
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-black font-bold shadow-md shadow-emerald-500/20 active:scale-95'
                      : isLightMode
                        ? 'opacity-40 cursor-not-allowed bg-zinc-200 text-zinc-400'
                        : 'opacity-40 cursor-not-allowed bg-zinc-900 text-zinc-500'
                  }`}
                >
                  <span>Next Ep</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* ORDER 5: Server selection and SUB/DUB options */}
            <ServerSelector
              currentServer={selectedServer}
              onSelectServer={handleSelectServer}
              playerMode={playerMode}
              onSelectPlayerMode={setPlayerMode}
              audioMode={audioMode}
              onSelectAudioMode={(mode) => {
                setAudioMode(mode);
                handleUpdateSettings({ preferredAudio: mode });
              }}
              episode={currentEpisode}
              hasDub={hasDub}
              reanimeMirrors={reanimeMirrors}
              selectedReAnimeMirror={reanimeServerName}
              onSelectReAnimeMirror={setReAnimeServerName}
              onRefreshSource={handleRefreshSource}
              isRefreshing={refreshingSource}
              autoSwitchedFrom={autoSwitchedFrom}
              isLightMode={isLightMode}
            />

            {/* ORDER 6: Season selector when supported */}
            <SeasonSelector
              seasons={seasons}
              onSelectSeason={(id) => goToWatch(id, 1)}
              isLightMode={isLightMode}
            />
          </div>

          {/* Right Column: Episodes Sidebar Beside Video Player */}
          <aside className="min-w-0 lg:sticky lg:top-20">
            <EpisodeGrid
              episodes={effectiveEpisodes}
              animeId={anime.id}
              currentEpisodeNumber={currentEpNum}
              onSelectEpisode={(epNum) => goToWatch(anime.id, epNum)}
              isLightMode={isLightMode}
              layoutVariant="sidebar"
              fallbackThumbnail={anime.background_image || anime.poster}
            />
          </aside>
        </div>

        {/* ORDER 7: Discover More Anime scrollable row */}
        {discoverMore.length > 0 && (
          <section className="pt-6">
            <div className="flex items-center justify-between mb-3 sm:mb-4">
              <h3 className={`text-base sm:text-lg font-bold tracking-tight ${isLightMode ? 'text-zinc-950' : 'text-white'}`}>
                Discover More Anime
              </h3>
              <span className="text-xs text-zinc-500">Scroll to explore</span>
            </div>

            <HorizontalAnimeRow ariaLabel="Discover More Anime">
              {discoverMore.map((item) => (
                <div
                  key={`watch-rel-${item.id}`}
                  className="w-[132px] sm:w-[152px] md:w-[164px] lg:w-[172px] shrink-0 snap-start flex"
                >
                  <div className="w-full flex">
                    <AnimeCard anime={item} />
                  </div>
                </div>
              ))}
            </HorizontalAnimeRow>
          </section>
        )}
      </div>

      {/* Auto Next Countdown Modal */}
      {showAutoNextModal && nextEpisode && (
        <AutoNextModal
          nextEpisodeNumber={nextEpisode.number}
          nextEpisodeTitle={nextEpisode.title}
          onConfirm={handleProceedNextEpisode}
          onCancel={() => setShowAutoNextModal(false)}
        />
      )}
    </div>
  );
};
