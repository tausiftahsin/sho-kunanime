import React from 'react';
import { Episode } from '../types/anime';
import { ReAnimeServerEntry } from '../services/animeApi';
import { Server, Volume2, PlayCircle } from 'lucide-react';

interface ServerSelectorProps {
  currentServer: string;
  onSelectServer: (serverId: string) => void;
  playerMode: 'hls' | 'original';
  onSelectPlayerMode: (mode: 'hls' | 'original') => void;
  audioMode: 'sub' | 'dub';
  onSelectAudioMode: (mode: 'sub' | 'dub') => void;
  episode: Episode;
  hasDub: boolean;
  reanimeMirrors?: ReAnimeServerEntry[];
  selectedReAnimeMirror?: string;
  onSelectReAnimeMirror?: (serverName: string) => void;
  onRefreshSource?: () => void;
  isRefreshing?: boolean;
  autoSwitchedFrom?: string;
  isLightMode?: boolean;
}

export const ServerSelector: React.FC<ServerSelectorProps> = ({
  currentServer,
  onSelectServer,
  playerMode,
  onSelectPlayerMode,
  audioMode,
  onSelectAudioMode,
  hasDub,
  reanimeMirrors = [],
  selectedReAnimeMirror,
  onSelectReAnimeMirror,
  autoSwitchedFrom,
  isLightMode,
}) => {
  const servers = [
    {
      id: 'megaplay',
      name: 'Server-1',
      icon: PlayCircle,
    },
    {
      id: 'reanime',
      name: 'Server-2',
      icon: PlayCircle,
    },
    {
      id: 'anipm',
      name: 'Server-3',
      icon: PlayCircle,
    },
  ];

  return (
    <div
      className={`w-full rounded-xl p-4 border transition-colors space-y-3.5 ${
        isLightMode
          ? 'bg-white border-zinc-200 text-zinc-900 shadow-sm'
          : 'bg-[#09090b] border-zinc-800/90 text-zinc-100'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Audio Mode Selection (SUB / DUB) */}
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <Volume2 className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
            Audio:
          </span>

          <div
            className={`flex items-center p-0.5 rounded-lg border ${
              isLightMode ? 'bg-zinc-100 border-zinc-200' : 'bg-black border-zinc-800'
            }`}
          >
            <button
              type="button"
              onClick={() => onSelectAudioMode('sub')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                audioMode === 'sub'
                  ? 'bg-emerald-500 text-black shadow-sm font-bold'
                  : isLightMode
                    ? 'text-zinc-600 hover:text-zinc-950'
                    : 'text-zinc-400 hover:text-white'
              }`}
            >
              SUB
            </button>
            <button
              type="button"
              onClick={() => hasDub && onSelectAudioMode('dub')}
              disabled={!hasDub}
              title={hasDub ? 'English Dubbed stream' : 'Dub not available for this episode on this server'}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-all ${
                audioMode === 'dub'
                  ? 'bg-emerald-500 text-black shadow-sm font-bold cursor-pointer'
                  : hasDub
                    ? isLightMode
                      ? 'text-zinc-600 hover:text-zinc-950 cursor-pointer'
                      : 'text-zinc-400 hover:text-white cursor-pointer'
                    : 'text-zinc-500 opacity-50 cursor-not-allowed'
              }`}
            >
              DUB {!hasDub && '(N/A)'}
            </button>
          </div>
        </div>

        {autoSwitchedFrom && (
          <span className="text-[11px] text-amber-500 dark:text-amber-400 font-medium">
            Auto failover active (switched from {autoSwitchedFrom})
          </span>
        )}
      </div>

      {/* Server Selection */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
          <span className="flex items-center gap-1.5 font-medium">
            <Server className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
            Server:
          </span>
        </div>

        <div className="flex flex-col gap-2 w-full sm:max-w-sm">
          {servers.map((server) => {
            const Icon = server.icon;
            const isSelected = currentServer === server.id;
            const isMegaplay = server.id === 'megaplay';
            const supportsHls = true;
            const isCActive = isSelected && supportsHls && playerMode === 'hls';
            const isOActive = isSelected && playerMode === 'original';

            return (
              <div
                key={server.id}
                onClick={() => onSelectServer(server.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectServer(server.id);
                  }
                }}
                className={`px-3.5 py-2.5 min-h-[48px] rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-3 ${
                  isSelected
                    ? isLightMode
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-950 shadow-sm ring-1 ring-emerald-500'
                      : 'bg-emerald-500/15 border-emerald-500/60 text-white shadow-sm ring-1 ring-emerald-500/60'
                    : isLightMode
                      ? 'bg-zinc-50 hover:bg-zinc-100 border-zinc-200 text-zinc-800'
                      : 'bg-[#111111] hover:bg-zinc-900 border-zinc-800 text-zinc-300'
                }`}
              >
                {/* Far Left: Server Name */}
                <span className="flex items-center gap-2 font-semibold text-xs min-w-0 truncate">
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-emerald-500 dark:text-emerald-400' : 'text-zinc-400'}`} />
                  <span className="truncate">{server.name}</span>
                </span>

                {/* Far Right: C / O Player Mode Buttons (ReAnime & ani.pm; Megaplay runs on Custom Player only) */}
                {!isMegaplay && (
                  <div
                    className={`flex items-center p-0.5 rounded-lg border shrink-0 ${
                      isLightMode ? 'bg-zinc-100 border-zinc-200' : 'bg-black border-zinc-800'
                    }`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectServer(server.id);
                        onSelectPlayerMode('hls');
                      }}
                      title="C (Custom HTML5 HLS Player)"
                      className={`w-7 h-7 flex items-center justify-center text-xs font-bold rounded-md transition-all cursor-pointer ${
                        isCActive
                          ? 'bg-emerald-500 text-black shadow-sm'
                          : isLightMode
                            ? 'text-zinc-600 hover:text-zinc-950'
                            : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      C
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectServer(server.id);
                        onSelectPlayerMode('original');
                      }}
                      title="O (Original Player)"
                      className={`w-7 h-7 flex items-center justify-center text-xs font-bold rounded-md transition-all cursor-pointer ${
                        isOActive
                          ? 'bg-emerald-500 text-black shadow-sm'
                          : isLightMode
                            ? 'text-zinc-600 hover:text-zinc-950'
                            : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      O
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* ReAnime Mirror Selector (HD-2 / HD-1 / H-SUB) */}
        {currentServer === 'reanime' && reanimeMirrors.length > 0 && onSelectReAnimeMirror && (
          <div className="pt-2 flex flex-wrap items-center gap-2">
            <span className={`text-[11px] font-medium ${isLightMode ? 'text-zinc-600' : 'text-zinc-400'}`}>
              Server-2 Mirror:
            </span>
            {reanimeMirrors.map((mirror) => {
              const active = selectedReAnimeMirror === mirror.serverName;
              const disabledForAudio = audioMode === 'dub' ? !mirror.dubUrl && !mirror.subUrl : false;
              return (
                <button
                  key={mirror.serverName}
                  type="button"
                  disabled={disabledForAudio}
                  onClick={() => onSelectReAnimeMirror(mirror.serverName)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer ${
                    active
                      ? 'bg-emerald-500 border-emerald-500 text-black font-bold shadow-sm'
                      : isLightMode
                        ? 'bg-zinc-100 hover:bg-zinc-200 border-zinc-200 text-zinc-700'
                        : 'bg-[#111111] hover:bg-zinc-900 border-zinc-800 text-zinc-300'
                  }`}
                >
                  {mirror.serverName}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
