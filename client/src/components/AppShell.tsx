import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AudioLines,
  Lock,
  LogOut,
  Menu,
  Monitor,
  MoreHorizontal,
  Plus,
  Power,
  Radio,
  Settings,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import type { ActiveSession, AuthUser, OnlineUser } from '../types';
import { getInitials } from '../lib/format';

interface AppShellProps {
  user: AuthUser;
  session?: ActiveSession | null;
  onlineUsers?: OnlineUser[];
  connected?: boolean;
  onOpenProfile?: () => void;
  onLogout: () => void;
  onOpenCreateSession?: () => void;
  onToggleLock?: () => Promise<void>;
  onCloseSession?: () => Promise<void>;
  children: React.ReactNode;
}

const AVATAR_TONES = [
  'bg-[#D95B38] text-white',
  'bg-[#2B6CB0] text-white',
  'bg-[#2F855A] text-white',
  'bg-[#B7791F] text-white',
  'bg-[#805AD5] text-white',
  'bg-[#C53030] text-white',
];

function avatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

export function AppShell({
  user,
  session,
  onlineUsers = [],
  connected = true,
  onOpenProfile,
  onLogout,
  onOpenCreateSession,
  onToggleLock,
  onCloseSession,
  children,
}: AppShellProps) {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const sessionMenuRef = useRef<HTMLDivElement | null>(null);

  const isHost = user.role === 'ADMIN' || user.role === 'HOST';
  const isPlaying = session?.playbackStatus === 'PLAYING';
  const isLocked = session?.status === 'LOCKED';

  useEffect(() => {
    const closeOnClickOutside = (e: MouseEvent) => {
      if (sessionMenuRef.current && !sessionMenuRef.current.contains(e.target as Node)) {
        setSessionMenuOpen(false);
      }
    };
    if (sessionMenuOpen) document.addEventListener('mousedown', closeOnClickOutside);
    return () => document.removeEventListener('mousedown', closeOnClickOutside);
  }, [sessionMenuOpen]);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-sidebar text-ink select-none">
      {/* Brand */}
      <div className="flex items-center justify-between px-4 pt-5 pb-4">
        <Link to="/" onClick={() => setMobileOpen(false)} className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-vermilion text-white">
            <AudioLines className="w-4 h-4" />
          </span>
          <span className="text-[15px] font-extrabold tracking-tight text-ink">Sumet Sound</span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-muted hover:text-ink hover:bg-subtle"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="px-2.5 space-y-0.5">
        <Link
          to="/"
          onClick={() => setMobileOpen(false)}
          className={`flex items-center justify-between rounded-xl px-3 py-2 text-[13px] font-semibold transition ${
            location.pathname === '/'
              ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(22,22,20,0.06)]'
              : 'text-muted hover:text-ink hover:bg-ink/[0.04]'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <Radio
              className={`w-4 h-4 ${
                location.pathname === '/' ? 'text-vermilion' : 'text-muted'
              }`}
            />
            Room
          </span>
          {isPlaying && (
            <span className="flex items-end gap-0.5 h-3">
              <span className="w-0.5 bg-vermilion rounded-full h-full animate-eqBar1 origin-bottom" />
              <span className="w-0.5 bg-vermilion rounded-full h-full animate-eqBar2 origin-bottom" />
              <span className="w-0.5 bg-vermilion rounded-full h-full animate-eqBar3 origin-bottom" />
            </span>
          )}
        </Link>

        <Link
          to="/tv"
          onClick={() => setMobileOpen(false)}
          className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-semibold transition ${
            location.pathname === '/tv'
              ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(22,22,20,0.06)]'
              : 'text-muted hover:text-ink hover:bg-ink/[0.04]'
          }`}
        >
          <Monitor className="w-4 h-4 text-muted" />
          TV Mode
        </Link>

        {user.role === 'ADMIN' && (
          <Link
            to="/admin"
            onClick={() => setMobileOpen(false)}
            className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-semibold transition ${
              location.pathname === '/admin'
                ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(22,22,20,0.06)]'
                : 'text-muted hover:text-ink hover:bg-ink/[0.04]'
            }`}
          >
            <ShieldCheck
              className={`w-4 h-4 ${
                location.pathname === '/admin' ? 'text-vermilion' : 'text-muted'
              }`}
            />
            Admin
          </Link>
        )}
      </nav>

      {/* Active Session Strip (Always visible across Room & Admin) */}
      {(session || isHost) && (
        <div className="px-3 mt-5 pt-4 border-t border-ink/[0.07]">
          {session ? (
            <div ref={sessionMenuRef} className="relative">
              <div className="flex items-center justify-between gap-2 px-1.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${
                        !connected
                          ? 'bg-amber-500'
                          : isPlaying
                            ? 'bg-emerald-500'
                            : 'bg-faint'
                      }`}
                    />
                    <span className="text-xs font-bold text-ink truncate" title={session.title}>
                      {session.title}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted pl-4 mt-0.5 font-mono">
                    {session.maxSongsPerUser} lagu/sesi{isLocked ? ' · terkunci' : ''}
                  </p>
                </div>

                {isHost && onOpenCreateSession && onToggleLock && onCloseSession && (
                  <button
                    type="button"
                    onClick={() => setSessionMenuOpen((o) => !o)}
                    className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-ink/[0.06] transition shrink-0"
                    title="Opsi Sesi"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </button>
                )}
              </div>

              {sessionMenuOpen && isHost && (
                <div className="absolute right-0 top-9 z-30 w-48 rounded-xl bg-surface border border-ink/10 shadow-xl p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setSessionMenuOpen(false);
                      onOpenCreateSession?.();
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 font-semibold text-ink hover:bg-paper transition"
                  >
                    <Plus className="w-3.5 h-3.5 text-vermilion" />
                    Sesi Baru
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSessionMenuOpen(false);
                      void onToggleLock?.();
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 font-medium text-ink hover:bg-paper transition"
                  >
                    {isLocked ? (
                      <>
                        <Unlock className="w-3.5 h-3.5" />
                        Buka Input
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        Kunci Input
                      </>
                    )}
                  </button>
                  <div className="my-1 border-t border-ink/[0.07]" />
                  <button
                    type="button"
                    onClick={() => {
                      setSessionMenuOpen(false);
                      if (window.confirm('Tutup sesi sekarang?')) {
                        void onCloseSession?.();
                      }
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 font-medium text-vermilion hover:bg-vermilion-soft transition"
                  >
                    <Power className="w-3.5 h-3.5" />
                    Tutup Sesi
                  </button>
                </div>
              )}
            </div>
          ) : (
            isHost &&
            onOpenCreateSession && (
              <button
                type="button"
                onClick={onOpenCreateSession}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-ink hover:bg-ink/85 text-white py-2 text-xs font-bold transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Sesi Baru
              </button>
            )
          )}
        </div>
      )}

      {/* Online Listeners */}
      <div className="flex-1 min-h-0 flex flex-col px-3 mt-5 overflow-hidden">
        <div className="flex items-center justify-between px-1.5 pb-2">
          <span className="text-[11px] font-semibold text-muted">Online</span>
          <span className="font-mono text-[11px] text-faint">{onlineUsers.length}</span>
        </div>

        <div className="flex-1 overflow-y-auto space-y-0.5 pr-1">
          {onlineUsers.map((u) => (
            <div
              key={u.userId}
              className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1.5"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold shrink-0 ${avatarTone(
                    u.userId
                  )}`}
                >
                  {getInitials(u.name)}
                </span>
                <span className="text-xs font-medium text-ink truncate">{u.name}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {u.role !== 'MEMBER' && (
                  <span className="text-[10px] font-bold text-vermilion">DJ</span>
                )}
                {u.hasTv && (
                  <span className="rounded bg-ink/[0.07] px-1 py-0.5 text-[9px] font-bold text-ink">
                    TV
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Bottom User Footer */}
      <div className="p-2.5 border-t border-ink/[0.08]">
        <div className="flex items-center justify-between gap-2 px-1.5 py-1">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold shrink-0 ${avatarTone(
                user.id
              )}`}
            >
              {getInitials(user.name)}
            </span>
            <span className="text-xs font-bold text-ink truncate">{user.name}</span>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {onOpenProfile && (
              <button
                type="button"
                onClick={onOpenProfile}
                className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-ink/[0.06] transition"
                title="Profil & Password"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="p-1.5 rounded-lg text-muted hover:text-vermilion hover:bg-vermilion-soft transition"
              title="Keluar"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-paper text-ink">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:block w-[228px] shrink-0 border-r border-ink/[0.08] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-ink/40 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-[248px] max-w-[82vw] h-full shadow-2xl">
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between gap-3 px-4 h-13 py-2.5 bg-paper/90 backdrop-blur-md border-b border-ink/[0.08]">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="p-1.5 -ml-1.5 rounded-lg text-ink hover:bg-subtle"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="text-sm font-extrabold truncate">
            {session ? session.title : 'Sumet Sound'}
          </span>
          <span className="font-mono text-xs text-muted shrink-0">{onlineUsers.length}</span>
        </header>

        <main className="flex-1 min-w-0">{children}</main>
      </div>
    </div>
  );
}
