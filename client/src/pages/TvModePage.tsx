import { useState } from 'react';
import { Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { ArrowLeft, AudioLines, Maximize, Moon, Sun, Users } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useRoom } from '../hooks/useRoom';
import { YouTubeSyncPlayer } from '../components/player/YouTubeSyncPlayer';

export function TvModePage() {
  const { user } = useAuth();
  const [lightHud, setLightHud] = useState(false);
  const {
    snapshot,
    clockOffsetMs,
    reactions,
    reportTrackMeta,
    reportTrackEnded,
    reportEmbedError,
  } = useRoom('tv');

  if (!user) return null;

  const isHost = user.role === 'ADMIN' || user.role === 'HOST';
  const session = snapshot?.session || null;
  const queue = snapshot?.queue || [];
  const currentTrack =
    session && session.currentItemId
      ? queue.find((item) => item.id === session.currentItemId) || null
      : null;
  const upNext = queue.filter((i) => i.status === 'QUEUED').slice(0, 2);
  const joinUrl = window.location.origin;

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.();
    } else {
      void document.exitFullscreen?.();
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-black text-white overflow-hidden select-none">
      {/* Minimal Floating Top Bar */}
      <div className="absolute top-4 left-4 right-4 z-40 flex items-center justify-between pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-black/75 border border-white/10 px-4 py-2 backdrop-blur-md">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-vermilion text-white">
            <AudioLines className="w-3.5 h-3.5" />
          </span>
          <span className="text-sm font-extrabold tracking-tight">Sumet Sound</span>
          {session && (
            <>
              <span className="text-white/30">/</span>
              <span className="text-xs font-medium text-white/80">{session.title}</span>
            </>
          )}
          <span className="text-white/30">·</span>
          <span className="inline-flex items-center gap-1 font-mono text-xs text-emerald-400 font-semibold">
            <Users className="w-3.5 h-3.5" />
            {snapshot?.onlineUsers.length || 0}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLightHud((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full bg-black/75 hover:bg-neutral-800 border border-white/10 px-3 py-2 text-xs font-semibold text-white/85 backdrop-blur-md transition"
            title="Ganti warna bar bawah (Gelap / Terang)"
          >
            {lightHud ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex items-center gap-1.5 rounded-full bg-black/75 hover:bg-neutral-800 border border-white/10 px-3.5 py-2 text-xs font-semibold text-white/90 backdrop-blur-md transition"
          >
            <Maximize className="w-3.5 h-3.5" />
            Fullscreen
          </button>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-full bg-black/75 hover:bg-neutral-800 border border-white/10 px-3.5 py-2 text-xs font-semibold text-white/90 backdrop-blur-md transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Kembali
          </Link>
        </div>
      </div>

      {/* Main Video Stage */}
      <div className="flex-1 min-h-0 relative">
        <YouTubeSyncPlayer
          session={session}
          currentTrack={currentTrack}
          clockOffsetMs={clockOffsetMs}
          isHost={isHost}
          isTvMode
          reactions={reactions}
          onReportMeta={reportTrackMeta}
          onTrackEnded={reportTrackEnded}
          onEmbedError={reportEmbedError}
        />
      </div>

      {/* Clean Bottom HUD */}
      <div
        className={`border-t px-6 py-4 flex items-center justify-between gap-6 transition-colors ${
          lightHud
            ? 'bg-paper text-ink border-ink/10'
            : 'bg-[#121210] text-white border-white/10'
        }`}
      >
        {/* Now Playing */}
        <div className="flex items-center gap-4 min-w-0 flex-1">
          <div className="flex items-end gap-1 h-7 px-1 shrink-0">
            <span
              className={`w-1.5 rounded-full bg-vermilion h-full origin-bottom ${
                session?.playbackStatus === 'PLAYING' ? 'animate-eqBar1' : 'scale-y-25 opacity-30'
              }`}
            />
            <span
              className={`w-1.5 rounded-full bg-vermilion h-full origin-bottom ${
                session?.playbackStatus === 'PLAYING' ? 'animate-eqBar2' : 'scale-y-25 opacity-30'
              }`}
            />
            <span
              className={`w-1.5 rounded-full bg-vermilion h-full origin-bottom ${
                session?.playbackStatus === 'PLAYING' ? 'animate-eqBar3' : 'scale-y-25 opacity-30'
              }`}
            />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-widest text-vermilion">
              {currentTrack ? 'Now Playing' : 'Standby'}
            </p>
            <h1 className="text-xl sm:text-2xl font-extrabold truncate">
              {currentTrack ? currentTrack.title : 'Menunggu lagu'}
            </h1>
            {currentTrack && (
              <p className={`text-sm truncate ${lightHud ? 'text-muted' : 'text-white/65'}`}>
                Requested by <span className="font-semibold">{currentTrack.requestedByName}</span>
                {currentTrack.channelName ? ` · ${currentTrack.channelName}` : ''}
              </p>
            )}
          </div>
        </div>

        {/* Up Next */}
        <div
          className={`hidden lg:block w-80 shrink-0 border-l pl-6 ${
            lightHud ? 'border-ink/10' : 'border-white/10'
          }`}
        >
          <p
            className={`text-[10px] font-bold uppercase tracking-widest mb-1.5 ${
              lightHud ? 'text-faint' : 'text-white/45'
            }`}
          >
            Berikutnya
          </p>
          {upNext.length === 0 ? (
            <p className={`text-xs ${lightHud ? 'text-muted' : 'text-white/50'}`}>
              Antrean kosong — scan QR untuk request lagu!
            </p>
          ) : (
            <ul className="space-y-1">
              {upNext.map((item, i) => (
                <li key={item.id} className="text-xs truncate">
                  <span className="font-mono opacity-50 mr-1.5">{i + 1}.</span>
                  <span className="font-semibold">{item.title}</span>
                  <span className="opacity-60"> — {item.requestedByName}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* QR Code */}
        <div
          className={`hidden sm:flex items-center gap-3 shrink-0 border-l pl-6 ${
            lightHud ? 'border-ink/10' : 'border-white/10'
          }`}
        >
          <div className="rounded-xl bg-white p-1.5 shadow-sm">
            <QRCodeSVG value={joinUrl} size={64} />
          </div>
          <div className="text-left">
            <p className="text-xs font-bold">Request Lagu</p>
            <p
              className={`text-[11px] max-w-[130px] leading-snug ${
                lightHud ? 'text-muted' : 'text-white/60'
              }`}
            >
              Scan QR di sini
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
