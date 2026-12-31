import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Loader2, X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useRoom } from '../hooks/useRoom';
import { api } from '../lib/api';
import { getDefaultSessionTitle } from '../lib/format';
import { AppShell } from './AppShell';
import { YouTubeSyncPlayer } from './player/YouTubeSyncPlayer';
import { RoomPage } from '../pages/RoomPage';
import { AdminPage } from '../pages/AdminPage';

/**
 * Persistent authenticated shell shared across Room (/) and Admin (/admin).
 * Keeping useRoom + YouTubeSyncPlayer mounted here guarantees music keeps
 * playing smoothly without reloading or stopping when Admin switches pages.
 */
export function MainWorkspaceLayout() {
  const { user, setUser, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const {
    snapshot,
    connected,
    clockOffsetMs,
    reactions,
    toasts,
    pushToast,
    dismissToast,
    sendChat,
    sendReaction,
    reportTrackMeta,
    reportTrackEnded,
    reportEmbedError,
  } = useRoom('room');

  const [isMiniPlayer, setIsMiniPlayer] = useState(false);

  // Create Session Modal state
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newSessionTitle, setNewSessionTitle] = useState(getDefaultSessionTitle);
  const [newMaxSongs, setNewMaxSongs] = useState(2);
  const [creatingSession, setCreatingSession] = useState(false);

  // Profile Modal state
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileName, setProfileName] = useState(user?.name || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  if (!user) return null;

  const isAdminRoute = location.pathname === '/admin' && user.role === 'ADMIN';
  const isHost = user.role === 'ADMIN' || user.role === 'HOST';
  const session = snapshot?.session || null;
  const queue = snapshot?.queue || [];
  const onlineUsers = snapshot?.onlineUsers || [];
  const currentTrack =
    session && session.currentItemId
      ? queue.find((item) => item.id === session.currentItemId) || null
      : null;
  const queuedCount = queue.filter((i) => i.status === 'QUEUED').length;

  // Automatically dock into Mini Player when browsing /admin so playback never stops!
  const effectiveIsMini = isAdminRoute || isMiniPlayer;

  const handleToggleMini = () => {
    if (isAdminRoute) {
      setIsMiniPlayer(false);
      navigate('/');
      return;
    }
    setIsMiniPlayer((m) => !m);
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSessionTitle.trim()) return;
    setCreatingSession(true);
    try {
      await api.room.createSession({
        title: newSessionTitle.trim(),
        maxSongsPerUser: newMaxSongs,
      });
      setCreateModalOpen(false);
      setNewSessionTitle(getDefaultSessionTitle());
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Gagal membuat sesi.');
    } finally {
      setCreatingSession(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await api.auth.updateProfile({
        name: profileName.trim() || undefined,
        currentPassword: currentPassword || undefined,
        newPassword: newPassword || undefined,
      });
      setUser(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setProfileOpen(false);
      pushToast('success', 'Profil berhasil diperbarui.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Gagal memperbarui profil.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleToggleLock = async () => {
    if (!session) return;
    const nextStatus = session.status === 'LOCKED' ? 'OPEN' : 'LOCKED';
    await api.room.updateSession(session.id, { status: nextStatus });
    pushToast(
      'info',
      nextStatus === 'LOCKED' ? 'Input lagu dikunci sementara.' : 'Input lagu dibuka kembali!'
    );
  };

  const handleCloseSession = async () => {
    if (!session) return;
    await api.room.updateSession(session.id, { status: 'CLOSED' });
    pushToast('info', 'Sesi ditutup.');
  };

  const toastStyles: Record<string, string> = {
    success: 'border-emerald-200 bg-surface text-ink',
    warning: 'border-amber-200 bg-surface text-ink',
    error: 'border-vermilion/30 bg-vermilion-soft text-vermilion',
    info: 'border-ink/10 bg-surface text-ink',
  };

  const toastDot: Record<string, string> = {
    success: 'bg-emerald-500',
    warning: 'bg-amber-500',
    error: 'bg-vermilion',
    info: 'bg-ink',
  };

  return (
    <AppShell
      user={user}
      session={session}
      onlineUsers={onlineUsers}
      connected={connected}
      onOpenProfile={() => {
        setProfileName(user.name);
        setProfileOpen(true);
      }}
      onLogout={() => void logout()}
      onOpenCreateSession={() => {
        setNewSessionTitle(getDefaultSessionTitle());
        setCreateModalOpen(true);
      }}
      onToggleLock={handleToggleLock}
      onCloseSession={handleCloseSession}
    >
      {/* Global Toast Stack */}
      <div className="fixed top-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start justify-between gap-2.5 rounded-xl border px-3.5 py-3 text-xs font-semibold shadow-lg ${
              toastStyles[t.level] || toastStyles.info
            }`}
          >
            <span className="flex items-start gap-2">
              <span
                className={`mt-1 h-2 w-2 rounded-full shrink-0 ${toastDot[t.level] || toastDot.info}`}
              />
              <span>{t.message}</span>
            </span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="opacity-50 hover:opacity-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>

      {/* PERSISTENT YOUTUBE PLAYER — stays mounted at the exact same DOM position across / and /admin! */}
      {session && (
        <div
          className={
            effectiveIsMini
              ? ''
              : 'mx-auto max-w-6xl px-4 sm:px-6 pt-4 sm:pt-6'
          }
        >
          <YouTubeSyncPlayer
            session={session}
            currentTrack={currentTrack}
            queuedCount={queuedCount}
            clockOffsetMs={clockOffsetMs}
            isHost={isHost}
            currentUserId={user.id}
            skipVotes={snapshot?.skipVotes}
            isMini={effectiveIsMini}
            onToggleMini={handleToggleMini}
            reactions={reactions}
            onReact={sendReaction}
            onPlay={async () => {
              try {
                await api.room.play();
              } catch (err) {
                pushToast('error', err instanceof Error ? err.message : 'Gagal memutar.');
              }
            }}
            onPause={async () => {
              await api.room.pause();
            }}
            onSkip={async () => {
              await api.room.skip();
            }}
            onVoteSkip={async () => {
              try {
                await api.room.voteSkip();
              } catch (err) {
                pushToast('error', err instanceof Error ? err.message : 'Gagal vote skip.');
              }
            }}
            onReportMeta={reportTrackMeta}
            onTrackEnded={reportTrackEnded}
            onEmbedError={reportEmbedError}
            onSeek={(sec) => {
              void api.room.seek(sec).catch((err) => {
                pushToast('error', err instanceof Error ? err.message : 'Gagal seek.');
              });
            }}
          />
        </div>
      )}

      {/* Active Page Content */}
      {isAdminRoute ? (
        <AdminPage hasMiniDock={Boolean(session)} />
      ) : (
        <RoomPage
          snapshot={snapshot}
          user={user}
          isHost={isHost}
          isMiniPlayer={isMiniPlayer}
          onOpenCreateSession={() => {
            setNewSessionTitle(getDefaultSessionTitle());
            setCreateModalOpen(true);
          }}
          onNotify={pushToast}
          onSendChat={sendChat}
        />
      )}

      {/* Create New Session Modal */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-ink/10 bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-extrabold text-ink">Sesi Baru</h3>
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="p-1 text-muted hover:text-ink"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateSession} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-ink mb-1.5">Nama Sesi</label>
                <input
                  type="text"
                  required
                  value={newSessionTitle}
                  onChange={(e) => setNewSessionTitle(e.target.value)}
                  placeholder="Contoh: Jumat Sore Santai"
                  className="w-full rounded-xl border border-ink/15 bg-paper px-3.5 py-2.5 text-sm text-ink focus:bg-surface focus:border-ink/40 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink mb-1.5">
                  Maksimal Lagu per Orang
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={newMaxSongs}
                  onChange={(e) => setNewMaxSongs(Number(e.target.value))}
                  className="w-full rounded-xl border border-ink/15 bg-paper px-3.5 py-2.5 text-sm text-ink font-mono focus:bg-surface focus:border-ink/40 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  className="rounded-xl border border-ink/10 px-4 py-2 text-xs font-semibold text-muted hover:text-ink hover:bg-paper"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={creatingSession}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-ink hover:bg-ink/85 disabled:opacity-50 px-4 py-2 text-xs font-bold text-white"
                >
                  {creatingSession && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Buka Sesi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Profile & Change Password Modal */}
      {profileOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-ink/10 bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-extrabold text-ink">Profil & Password</h3>
              <button
                type="button"
                onClick={() => setProfileOpen(false)}
                className="p-1 text-muted hover:text-ink"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Email</label>
                <input
                  type="text"
                  disabled
                  value={user.email}
                  className="w-full rounded-xl border border-ink/10 bg-paper px-3.5 py-2 text-sm text-muted"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink mb-1">Nickname</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="w-full rounded-xl border border-ink/15 bg-paper px-3.5 py-2 text-sm text-ink focus:bg-surface focus:border-ink/40 focus:outline-none"
                />
              </div>

              <div className="border-t border-ink/[0.08] pt-3.5 space-y-2.5">
                <p className="text-xs font-semibold text-muted">
                  Ganti Password (kosongkan jika tidak mengubah)
                </p>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Password saat ini"
                  className="w-full rounded-xl border border-ink/15 bg-paper px-3.5 py-2 text-sm text-ink placeholder:text-faint focus:bg-surface focus:border-ink/40 focus:outline-none"
                />
                <input
                  type="password"
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Password baru (min. 6 karakter)"
                  className="w-full rounded-xl border border-ink/15 bg-paper px-3.5 py-2 text-sm text-ink placeholder:text-faint focus:bg-surface focus:border-ink/40 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProfileOpen(false)}
                  className="rounded-xl border border-ink/10 px-4 py-2 text-xs font-semibold text-muted hover:text-ink hover:bg-paper"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-ink hover:bg-ink/85 disabled:opacity-50 px-4 py-2 text-xs font-bold text-white"
                >
                  {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Simpan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
