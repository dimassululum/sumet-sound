import { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Music2,
  Pause,
  Play,
  RefreshCw,
  SkipForward,
  SmilePlus,
  Volume2,
  VolumeX,
  Vote,
} from 'lucide-react';
import type {
  ActiveSession,
  EnrichedQueueItem,
  FloatingReaction,
  SkipVoteState,
} from '../../types';
import { formatTime } from '../../lib/format';
import { EmojiPickerPopover } from '../EmojiPickerPopover';

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement | string,
        options: {
          videoId?: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (event: { target: YTPlayerInstance }) => void;
            onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
            onError?: (event: { data: number; target: YTPlayerInstance }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState: {
        UNSTARTED: number;
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
        BUFFERING: number;
        CUED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YTPlayerInstance {
  loadVideoById: (args: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (args: { videoId: string; startSeconds?: number }) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setVolume: (volume: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  getVideoData?: () => { title?: string; video_id?: string };
  destroy: () => void;
}

let ytApiPromise: Promise<void> | null = null;

function loadYouTubeIframeAPI(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve) => {
    const previousCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (previousCallback) previousCallback();
      resolve();
    };

    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

const QUICK_EMOJIS = ['🔥', '❤️', '😂', '🎸', '👏', '💃'];

interface YouTubeSyncPlayerProps {
  session: ActiveSession | null;
  currentTrack: EnrichedQueueItem | null;
  queuedCount?: number;
  clockOffsetMs: number;
  isHost: boolean;
  currentUserId?: string;
  skipVotes?: SkipVoteState;
  isMini?: boolean;
  isTvMode?: boolean;
  onToggleMini?: () => void;
  reactions: FloatingReaction[];
  onReact?: (emoji: string) => void;
  onPlay?: () => Promise<void>;
  onPause?: () => Promise<void>;
  onSkip?: () => Promise<void>;
  onVoteSkip?: () => Promise<void>;
  onReportMeta: (itemId: string, durationSec?: number, title?: string) => void;
  onTrackEnded: (itemId: string) => void;
  onEmbedError: (itemId: string, errorCode: number) => void;
  onSeek?: (positionSec: number) => void;
}

export function YouTubeSyncPlayer({
  session,
  currentTrack,
  queuedCount = 0,
  clockOffsetMs,
  isHost,
  currentUserId,
  skipVotes,
  isMini = false,
  isTvMode = false,
  onToggleMini,
  reactions,
  onReact,
  onPlay,
  onPause,
  onSkip,
  onVoteSkip,
  onReportMeta,
  onTrackEnded,
  onEmbedError,
  onSeek,
}: YouTubeSyncPlayerProps) {
  const hostElementRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const [playerReady, setPlayerReady] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [localMuted, setLocalMuted] = useState(false);
  const [transportBusy, setTransportBusy] = useState(false);
  const [reactionPickerOpen, setReactionPickerOpen] = useState(false);
  const [localVolume, setLocalVolume] = useState<number>(() => {
    const saved = Number(localStorage.getItem('sumet_volume'));
    return Number.isFinite(saved) && saved >= 0 && saved <= 100 ? saved : 80;
  });
  const [displayTimeSec, setDisplayTimeSec] = useState(0);
  const [knownDurationSec, setKnownDurationSec] = useState<number>(0);

  const loadedVideoIdRef = useRef<string | null>(null);
  const lastEndedItemRef = useRef<string | null>(null);

  const latestRef = useRef({
    session,
    currentTrack,
    clockOffsetMs,
    audioUnlocked,
    localMuted,
    localVolume,
    onReportMeta,
    onTrackEnded,
    onEmbedError,
  });
  latestRef.current = {
    session,
    currentTrack,
    clockOffsetMs,
    audioUnlocked,
    localMuted,
    localVolume,
    onReportMeta,
    onTrackEnded,
    onEmbedError,
  };

  const computeTargetSec = (): number => {
    const { session: s, clockOffsetMs: offset } = latestRef.current;
    if (!s || !s.currentItemId) return 0;
    if (s.playbackStatus === 'PLAYING' && s.playbackStartedAtMs) {
      return Math.max(0, (Date.now() + offset - s.playbackStartedAtMs) / 1000);
    }
    return Math.max(0, s.playbackPausedAtSec || 0);
  };

  // Mount single YT.Player once
  useEffect(() => {
    let disposed = false;

    void loadYouTubeIframeAPI().then(() => {
      if (disposed || !hostElementRef.current || !window.YT?.Player) return;

      const mountTarget = document.createElement('div');
      mountTarget.className = 'w-full h-full';
      hostElementRef.current.innerHTML = '';
      hostElementRef.current.appendChild(mountTarget);

      playerRef.current = new window.YT.Player(mountTarget, {
        playerVars: {
          autoplay: 0,
          controls: 0,
          disablekb: 1,
          fs: 0,
          modestbranding: 1,
          rel: 0,
          iv_load_policy: 3,
          playsinline: 1,
          origin: window.location.origin,
        },
        events: {
          onReady: (event) => {
            if (disposed) return;
            event.target.setVolume(latestRef.current.localVolume);
            setPlayerReady(true);
          },
          onStateChange: (event) => {
            if (disposed) return;
            const { currentTrack: track, onReportMeta: reportMeta, onTrackEnded: ended } =
              latestRef.current;
            if (!track) return;

            if (event.data === window.YT?.PlayerState.PLAYING) {
              const dur = event.target.getDuration();
              const ytTitle = event.target.getVideoData?.()?.title;
              if (dur && dur > 1) {
                setKnownDurationSec(dur);
                reportMeta(track.id, dur, ytTitle);
              }
            }

            if (event.data === window.YT?.PlayerState.ENDED) {
              if (lastEndedItemRef.current !== track.id) {
                lastEndedItemRef.current = track.id;
                ended(track.id);
              }
            }
          },
          onError: (event) => {
            if (disposed) return;
            const { currentTrack: track, onEmbedError: reportErr } = latestRef.current;
            if (track) {
              reportErr(track.id, event.data);
            }
          },
        },
      });
    });

    return () => {
      disposed = true;
      try {
        playerRef.current?.destroy();
      } catch {
        // ignore
      }
      playerRef.current = null;
      loadedVideoIdRef.current = null;
      setPlayerReady(false);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem('sumet_volume', String(localVolume));
    const player = playerRef.current;
    if (!player || !playerReady) return;
    try {
      player.setVolume(localVolume);
      if (localMuted || !audioUnlocked) {
        player.mute();
      } else {
        player.unMute();
      }
    } catch {
      // ignore
    }
  }, [localVolume, localMuted, audioUnlocked, playerReady]);

  const syncNow = (forceSeek = false) => {
    const player = playerRef.current;
    const {
      session: s,
      currentTrack: track,
      audioUnlocked: unlocked,
      localMuted: muted,
      localVolume: vol,
    } = latestRef.current;
    if (!player || !playerReady) return;

    if (!s || !track || s.playbackStatus === 'IDLE') {
      if (loadedVideoIdRef.current) {
        try {
          player.stopVideo();
        } catch {
          // ignore
        }
        loadedVideoIdRef.current = null;
      }
      setDisplayTimeSec(0);
      setKnownDurationSec(0);
      return;
    }

    const targetSec = computeTargetSec();
    const isPlayingNow = s.playbackStatus === 'PLAYING';

    if (track.durationSec && track.durationSec > 0) {
      setKnownDurationSec(track.durationSec);
    }

    try {
      if (loadedVideoIdRef.current !== track.youtubeVideoId) {
        loadedVideoIdRef.current = track.youtubeVideoId;
        lastEndedItemRef.current = null;

        if (isPlayingNow && unlocked) {
          if (muted) player.mute();
          else {
            player.unMute();
            player.setVolume(vol);
          }
          player.loadVideoById({ videoId: track.youtubeVideoId, startSeconds: targetSec });
        } else {
          player.cueVideoById({ videoId: track.youtubeVideoId, startSeconds: targetSec });
        }
        setDisplayTimeSec(targetSec);
        return;
      }

      const ytState = player.getPlayerState();

      if (isPlayingNow) {
        if (!unlocked) {
          if (ytState === window.YT?.PlayerState.PLAYING) {
            player.pauseVideo();
          }
          return;
        }

        if (muted) player.mute();
        else {
          player.unMute();
          player.setVolume(vol);
        }

        const currentTime = player.getCurrentTime() || 0;
        const drift = Math.abs(currentTime - targetSec);
        if (forceSeek || drift > 1.8) {
          player.seekTo(targetSec, true);
        }
        if (
          ytState !== window.YT?.PlayerState.PLAYING &&
          ytState !== window.YT?.PlayerState.BUFFERING
        ) {
          player.playVideo();
        }
      } else {
        if (ytState === window.YT?.PlayerState.PLAYING) {
          player.pauseVideo();
        }
        const currentTime = player.getCurrentTime() || 0;
        if (forceSeek || Math.abs(currentTime - targetSec) > 1.0) {
          player.seekTo(targetSec, true);
        }
      }
    } catch {
      // ignore player state transition
    }
  };

  useEffect(() => {
    syncNow(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    playerReady,
    audioUnlocked,
    currentTrack?.id,
    session?.playbackStatus,
    session?.playbackStartedAtMs,
    session?.playbackPausedAtSec,
  ]);

  useEffect(() => {
    const driftTimer = setInterval(() => {
      syncNow(false);
    }, 1800);

    const uiTimer = setInterval(() => {
      const s = latestRef.current.session;
      const track = latestRef.current.currentTrack;
      if (!s || !track || s.playbackStatus === 'IDLE') {
        setDisplayTimeSec(0);
        return;
      }
      const target = computeTargetSec();
      const maxDur = track.durationSec || knownDurationSec || 0;
      setDisplayTimeSec(maxDur > 0 ? Math.min(target, maxDur) : target);
    }, 250);

    return () => {
      clearInterval(driftTimer);
      clearInterval(uiTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerReady, knownDurationSec]);

  const handleUnlockAudio = () => {
    setAudioUnlocked(true);
    setLocalMuted(false);
    const player = playerRef.current;
    const track = latestRef.current.currentTrack;
    const s = latestRef.current.session;
    if (!player || !track || !s) return;

    const targetSec = computeTargetSec();
    try {
      player.unMute();
      player.setVolume(localVolume);
      if (loadedVideoIdRef.current !== track.youtubeVideoId) {
        loadedVideoIdRef.current = track.youtubeVideoId;
        player.loadVideoById({ videoId: track.youtubeVideoId, startSeconds: targetSec });
      } else {
        player.seekTo(targetSec, true);
        if (s.playbackStatus === 'PLAYING') {
          player.playVideo();
        }
      }
    } catch {
      // ignore
    }
  };

  const runTransport = async (fn?: () => Promise<void>) => {
    if (!fn || transportBusy) return;
    // Clicking Host Play also naturally counts as a user gesture -> unlock audio!
    if (!audioUnlocked) setAudioUnlocked(true);
    setTransportBusy(true);
    try {
      await fn();
    } finally {
      setTransportBusy(false);
    }
  };

  const durationForBar = currentTrack?.durationSec || knownDurationSec || 0;
  const progressPct =
    durationForBar > 0 ? Math.min(100, Math.max(0, (displayTimeSec / durationForBar) * 100)) : 0;

  const isPlaying = session?.playbackStatus === 'PLAYING';
  const isPaused = session?.playbackStatus === 'PAUSED';
  const showAutoplayOverlay = Boolean(currentTrack && isPlaying && !audioUnlocked);
  const hasVotedSkip = Boolean(
    currentUserId &&
      currentTrack &&
      skipVotes?.itemId === currentTrack.id &&
      skipVotes.voterIds.includes(currentUserId)
  );
  const skipVoteCount =
    currentTrack && skipVotes?.itemId === currentTrack.id ? skipVotes.count : 0;
  const skipVoteRequired = skipVotes?.required ?? 2;

  const handleProgressBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isHost || !onSeek || !durationForBar) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeek(Math.floor(ratio * durationForBar));
  };

  // === TV Mode renders full-bleed stage directly ===
  if (isTvMode) {
    return (
      <div className="relative w-full h-full flex flex-col bg-black overflow-hidden">
        <div className="relative flex-1 w-full bg-black overflow-hidden">
          <div
            ref={hostElementRef}
            className={`w-full h-full ${currentTrack ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
          />
          {currentTrack && audioUnlocked && (
            <div className="absolute inset-0 z-10 pointer-events-auto bg-transparent" />
          )}
          {!currentTrack && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center p-8 text-center bg-neutral-950">
              <Music2 className="w-8 h-8 text-vermilion mb-3" />
              <h3 className="text-xl font-extrabold text-white">
                {session ? 'Menunggu lagu' : 'Belum ada sesi'}
              </h3>
            </div>
          )}
          {showAutoplayOverlay && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-6 text-center bg-black/75 backdrop-blur-md">
              <button
                type="button"
                onClick={handleUnlockAudio}
                className="flex items-center gap-3 rounded-full bg-vermilion hover:bg-vermilion-hover text-white font-bold px-8 py-4 text-lg shadow-2xl transition hover:scale-[1.03]"
              >
                <Play className="w-5 h-5 fill-current" />
                <span>Aktifkan Audio Speaker Kantor (Live)</span>
              </button>
            </div>
          )}
          {/* Floating Emoji Reactions */}
          <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
            {reactions.map((r) => (
              <div
                key={r.id}
                style={{ left: `${r.leftPercent}%` }}
                className="absolute bottom-4 flex flex-col items-center animate-floatUp"
              >
                <span className="text-5xl drop-shadow-lg">{r.emoji}</span>
                <span className="mt-0.5 rounded-full bg-black/70 px-2.5 py-0.5 text-xs font-semibold text-white">
                  {r.userName.split(' ')[0]}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // === Normal Stage + Persistent Mini Mode (NEVER unmounts YouTube iframe!) ===
  return (
    <>
      <section
        className={
          isMini
            ? ''
            : 'rounded-2xl bg-surface border border-ink/[0.08] shadow-[0_1px_3px_rgba(22,22,20,0.04)]'
        }
      >
        <div className={isMini ? '' : 'grid grid-cols-1 xl:grid-cols-12'}>
          {/* PERSISTENT VIDEO CONTAINER — smoothly docks as floating PiP in Mini Mode without reload */}
          <div
            className={
              isMini
                ? 'fixed right-5 bottom-[84px] z-40 w-[256px] rounded-xl overflow-hidden shadow-2xl border border-ink/15 bg-black transition-all'
                : 'xl:col-span-7 relative bg-[#121210] rounded-t-2xl xl:rounded-l-2xl xl:rounded-tr-none overflow-hidden'
            }
          >
            {isMini && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#161614] text-white text-[11px]">
                <span className="font-semibold truncate">
                  {currentTrack ? currentTrack.title : 'Sumet Sound'}
                </span>
                {onToggleMini && (
                  <button
                    type="button"
                    onClick={onToggleMini}
                    className="p-1 rounded hover:bg-white/15 shrink-0"
                    title="Perbesar video"
                  >
                    <Maximize2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            <div className="relative aspect-video w-full bg-[#121210] overflow-hidden">
              <div
                ref={hostElementRef}
                className={`w-full h-full ${currentTrack ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
              />

              {currentTrack && audioUnlocked && (
                <div className="absolute inset-0 z-10 pointer-events-auto bg-transparent" />
              )}

              {/* Idle Placeholder */}
              {!currentTrack && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center p-6 text-center bg-[#141412]">
                  <Music2 className="w-7 h-7 text-white/40 mb-2.5" />
                  <p className={`font-semibold text-white/80 ${isMini ? 'text-xs' : 'text-sm'}`}>
                    {queuedCount > 0 ? `${queuedCount} lagu di antrean` : 'Belum ada lagu'}
                  </p>
                </div>
              )}

              {/* Autoplay Unlock Overlay */}
              {showAutoplayOverlay && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-4 text-center bg-[#121210]/75 backdrop-blur-sm">
                  <button
                    type="button"
                    onClick={handleUnlockAudio}
                    className={`inline-flex items-center gap-2 rounded-full bg-vermilion hover:bg-vermilion-hover text-white font-bold shadow-xl transition hover:scale-[1.03] ${
                      isMini ? 'px-3 py-1.5 text-[11px]' : 'px-5 py-2.5 text-sm'
                    }`}
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>{isMini ? 'Aktifkan Suara' : 'Aktifkan Suara'}</span>
                  </button>
                </div>
              )}

              {/* Paused Badge */}
              {currentTrack && isPaused && (
                <div className="absolute top-3 left-3 z-20 rounded-full bg-white/95 px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-ink shadow">
                  DIJEDA
                </div>
              )}

              {/* Floating Emoji Reactions */}
              <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
                {reactions.map((r) => (
                  <div
                    key={r.id}
                    style={{ left: `${r.leftPercent}%` }}
                    className="absolute bottom-2 flex flex-col items-center animate-floatUp"
                  >
                    <span className={isMini ? 'text-2xl' : 'text-3xl drop-shadow'}>{r.emoji}</span>
                    {!isMini && (
                      <span className="mt-0.5 rounded-full bg-ink/80 px-2 py-0.5 text-[10px] font-semibold text-white">
                        {r.userName.split(' ')[0]}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* RIGHT SIDE OF STAGE (NORMAL MODE): UNIFIED NOW PLAYING + TRANSPORT + VOLUME + REACTIONS */}
          {!isMini && (
            <div className="xl:col-span-5 flex flex-col justify-between p-5 sm:p-6 bg-surface rounded-b-2xl xl:rounded-r-2xl xl:rounded-bl-none xl:border-l border-t xl:border-t-0 border-ink/[0.07]">
              {/* Top Meta Row */}
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-xs font-semibold">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        isPlaying
                          ? 'bg-vermilion animate-pulse'
                          : isPaused
                            ? 'bg-amber-500'
                            : 'bg-faint'
                      }`}
                    />
                    <span className={isPlaying ? 'text-vermilion' : 'text-muted'}>
                      {isPlaying ? 'Diputar' : isPaused ? 'Dijeda' : 'Standby'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    {currentTrack && (
                      <button
                        type="button"
                        onClick={() => syncNow(true)}
                        className="p-1.5 rounded-full text-muted hover:text-ink hover:bg-paper transition"
                        title="Sinkronkan ulang"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {onToggleMini && (
                      <button
                        type="button"
                        onClick={onToggleMini}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-muted hover:text-ink hover:bg-paper transition"
                        title="Mini Player"
                      >
                        <Minimize2 className="w-3 h-3" />
                        Mini
                      </button>
                    )}
                  </div>
                </div>

                {/* Track Title & Requester */}
                <div className="space-y-1">
                  <h2
                    className="text-xl font-extrabold tracking-tight text-ink leading-snug line-clamp-2"
                    title={currentTrack?.title}
                  >
                    {currentTrack ? currentTrack.title : 'Belum ada lagu diputar'}
                  </h2>
                  {currentTrack && (
                    <p className="text-xs text-muted">
                      {currentTrack.channelName || 'YouTube'} ·{' '}
                      <span className="font-semibold text-ink">{currentTrack.requestedByName}</span>
                    </p>
                  )}
                </div>
              </div>

              {/* Middle: Scrubber + Unified Transport Controls */}
              <div className="space-y-4 my-5">
                {/* Precision Scrubber */}
                <div className="space-y-1.5">
                  <div
                    onClick={handleProgressBarClick}
                    title={isHost ? 'Klik untuk geser waktu lagu (Host)' : undefined}
                    className={`h-1.5 w-full rounded-full bg-ink/[0.09] overflow-hidden ${
                      isHost && durationForBar > 0 ? 'cursor-pointer hover:h-2 transition-all' : ''
                    }`}
                  >
                    <div
                      className="h-full rounded-full bg-vermilion transition-[width] duration-200"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <div className="flex justify-between font-mono text-[11px] text-muted tabular-nums">
                    <span>{formatTime(displayTimeSec)}</span>
                    <span>{formatTime(durationForBar || null)}</span>
                  </div>
                </div>

                {/* Transport + Local Volume Row */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {isHost && (
                      <>
                        {isPlaying ? (
                          <button
                            type="button"
                            disabled={transportBusy}
                            onClick={() => void runTransport(onPause)}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-ink hover:bg-ink/85 disabled:opacity-40 text-white shadow-md transition active:scale-95"
                            title="Jeda untuk semua"
                          >
                            <Pause className="w-4 h-4 fill-current" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={transportBusy || (!currentTrack && queuedCount === 0)}
                            onClick={() => void runTransport(onPlay)}
                            className={`inline-flex items-center justify-center gap-2 rounded-full bg-ink hover:bg-ink/85 disabled:opacity-35 text-white font-bold shadow-md transition active:scale-95 ${
                              !currentTrack ? 'h-11 px-4 text-xs' : 'h-11 w-11'
                            }`}
                            title={isPaused ? 'Lanjutkan pemutaran' : 'Mulai putar playlist'}
                          >
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                            {!currentTrack && <span>Mulai Putar</span>}
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={transportBusy || (!currentTrack && queuedCount === 0)}
                          onClick={() => void runTransport(onSkip)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-paper hover:bg-subtle disabled:opacity-35 px-3.5 text-xs font-semibold text-ink transition"
                          title="Skip langsung (DJ)"
                        >
                          <SkipForward className="w-3.5 h-3.5" />
                          Skip
                        </button>
                      </>
                    )}

                    {/* Vote-to-Skip Pill (For All Listeners!) */}
                    {currentTrack && onVoteSkip && (
                      <button
                        type="button"
                        disabled={transportBusy}
                        onClick={() => void runTransport(onVoteSkip)}
                        className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition focus:outline-none ${
                          hasVotedSkip
                            ? 'border-vermilion/30 bg-vermilion-soft text-vermilion'
                            : 'border-ink/[0.08] bg-paper hover:bg-subtle text-ink'
                        }`}
                        title={
                          hasVotedSkip
                            ? 'Klik untuk batal Vote Skip'
                            : `Vote lewati lagu ini (butuh ${skipVoteRequired} suara)`
                        }
                      >
                        <Vote className="w-3.5 h-3.5" />
                        <span>Vote Skip</span>
                        <span className="font-mono text-[11px] opacity-80">
                          {skipVoteCount}/{skipVoteRequired}
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Local Volume */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (!audioUnlocked && isPlaying) handleUnlockAudio();
                        else setLocalMuted((m) => !m);
                      }}
                      className="p-1.5 rounded-full text-muted hover:text-ink hover:bg-paper transition"
                      title={localMuted ? 'Nyalakan suara' : 'Mute lokal'}
                    >
                      {localMuted || localVolume === 0 ? (
                        <VolumeX className="w-4 h-4 text-vermilion" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
                      )}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={localMuted ? 0 : localVolume}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setLocalVolume(v);
                        if (v > 0 && localMuted) setLocalMuted(false);
                      }}
                      aria-label="Volume lokal"
                      className="w-20 accent-[#161614] cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              {/* Bottom: Clean Emoji Reaction Strip + Pop-up Picker */}
              {onReact && (
                <div className="pt-3 border-t border-ink/[0.07] flex items-center gap-1 relative">
                  {QUICK_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => onReact(emoji)}
                      className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-paper active:scale-90 text-base transition focus:outline-none"
                      title={`Kirim ${emoji}`}
                    >
                      {emoji}
                    </button>
                  ))}

                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setReactionPickerOpen((o) => !o)}
                      className={`flex h-8 w-8 items-center justify-center rounded-full transition focus:outline-none ${
                        reactionPickerOpen
                          ? 'bg-ink text-white'
                          : 'text-muted hover:text-ink hover:bg-paper'
                      }`}
                      title="Emoji lainnya"
                    >
                      <SmilePlus className="w-4 h-4" />
                    </button>

                    <EmojiPickerPopover
                      open={reactionPickerOpen}
                      onClose={() => setReactionPickerOpen(false)}
                      onSelect={(emoji) => onReact(emoji)}
                      closeOnSelect={false}
                      placement="top"
                      align="right"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* SPOTIFY-STYLE BOTTOM DOCK BAR WHEN IN MINI / WORK MODE */}
      {isMini && (
        <div className="fixed bottom-0 left-0 lg:left-[228px] right-0 z-30 bg-surface/95 backdrop-blur-md border-t border-ink/[0.1] px-4 sm:px-6 py-2.5 shadow-[0_-4px_20px_rgba(22,22,20,0.06)]">
          <div className="mx-auto max-w-6xl flex items-center justify-between gap-4">
            {/* Left: Now Playing Info */}
            <div className="flex items-center gap-3 min-w-0 w-1/3">
              {currentTrack ? (
                <>
                  <img
                    src={currentTrack.thumbnailUrl}
                    alt={currentTrack.title}
                    className="w-11 h-11 rounded-lg object-cover shrink-0 bg-subtle"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-ink truncate">{currentTrack.title}</p>
                    <p className="text-[11px] text-muted truncate">
                      {currentTrack.requestedByName}
                    </p>
                  </div>
                </>
              ) : (
                <p className="text-xs font-medium text-muted truncate">Belum ada lagu diputar</p>
              )}
            </div>

            {/* Center: Transport + Scrubber */}
            <div className="flex flex-col items-center gap-1 flex-1 max-w-md">
              <div className="flex items-center gap-2">
                {isHost && (
                  <>
                    <button
                      type="button"
                      disabled={transportBusy || (!currentTrack && queuedCount === 0)}
                      onClick={() => void runTransport(isPlaying ? onPause : onPlay)}
                      className="h-8 w-8 rounded-full bg-ink hover:bg-ink/85 disabled:opacity-35 text-white flex items-center justify-center transition"
                    >
                      {isPlaying ? (
                        <Pause className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={transportBusy || (!currentTrack && queuedCount === 0)}
                      onClick={() => void runTransport(onSkip)}
                      className="p-1.5 rounded-full text-muted hover:text-ink hover:bg-paper disabled:opacity-35"
                    >
                      <SkipForward className="w-4 h-4" />
                    </button>
                  </>
                )}
                {!isHost && currentTrack && (
                  <button
                    type="button"
                    onClick={() => syncNow(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted hover:text-ink"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Sync
                  </button>
                )}
                {currentTrack && onVoteSkip && (
                  <button
                    type="button"
                    disabled={transportBusy}
                    onClick={() => void runTransport(onVoteSkip)}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      hasVotedSkip
                        ? 'bg-vermilion-soft text-vermilion'
                        : 'bg-paper hover:bg-subtle text-muted hover:text-ink'
                    }`}
                    title="Vote Skip"
                  >
                    <Vote className="w-3 h-3" />
                    <span className="font-mono">
                      {skipVoteCount}/{skipVoteRequired}
                    </span>
                  </button>
                )}
              </div>

              <div className="w-full flex items-center gap-2 font-mono text-[10px] text-muted tabular-nums">
                <span>{formatTime(displayTimeSec)}</span>
                <div
                  onClick={handleProgressBarClick}
                  className={`flex-1 h-1 rounded-full bg-ink/[0.1] overflow-hidden ${
                    isHost && durationForBar > 0 ? 'cursor-pointer' : ''
                  }`}
                >
                  <div
                    className="h-full rounded-full bg-vermilion"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <span>{formatTime(durationForBar || null)}</span>
              </div>
            </div>

            {/* Right: Volume + Restore */}
            <div className="flex items-center justify-end gap-2.5 w-1/3">
              <div className="hidden sm:flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (!audioUnlocked && isPlaying) handleUnlockAudio();
                    else setLocalMuted((m) => !m);
                  }}
                  className="p-1 text-muted hover:text-ink"
                >
                  {localMuted || localVolume === 0 ? (
                    <VolumeX className="w-4 h-4 text-vermilion" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={localMuted ? 0 : localVolume}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setLocalVolume(v);
                    if (v > 0 && localMuted) setLocalMuted(false);
                  }}
                  className="w-16 accent-[#161614] cursor-pointer"
                />
              </div>

              {onToggleMini && (
                <button
                  type="button"
                  onClick={onToggleMini}
                  className="inline-flex items-center gap-1.5 rounded-full bg-paper hover:bg-subtle px-3 py-1.5 text-xs font-semibold text-ink transition"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Perbesar</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
