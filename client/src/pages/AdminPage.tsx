import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  Power,
  Search,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { api } from '../lib/api';
import { formatDateShort, getDefaultSessionTitle } from '../lib/format';
import type {
  AdminUsersResponse,
  AuthUser,
  EnrichedQueueItem,
  SessionHistorySummary,
  UserRole,
  UserStatus,
} from '../types';

export function AdminPage({ hasMiniDock = false }: { hasMiniDock?: boolean }) {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<'users' | 'sessions'>('users');

  // Users state
  const [usersData, setUsersData] = useState<AdminUsersResponse | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'UNCLAIMED'>('ALL');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'DJ' | 'LISTENER'>('ALL');

  // Import Modal
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [rawImport, setRawImport] = useState('');
  const [importing, setImporting] = useState(false);

  // Overflow Menus (shared outside-click handling)
  const [openUserMenuId, setOpenUserMenuId] = useState<string | null>(null);
  const [openSessionMenuId, setOpenSessionMenuId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Temporary Password Modal
  const [tempPasswordModal, setTempPasswordModal] = useState<{
    user: AuthUser;
    password: string;
  } | null>(null);
  const [copiedTempPass, setCopiedTempPass] = useState(false);

  // Sessions state
  const [sessions, setSessions] = useState<SessionHistorySummary[]>([]);
  const [sessionFilter, setSessionFilter] = useState<'ALL' | 'ACTIVE' | 'CLOSED'>('ALL');
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [expandedItems, setExpandedItems] = useState<EnrichedQueueItem[]>([]);

  // Create / Edit Session Modal
  const [sessionModal, setSessionModal] = useState<
    | { mode: 'create' }
    | { mode: 'edit'; session: SessionHistorySummary }
    | null
  >(null);
  const [sessionTitleInput, setSessionTitleInput] = useState('');
  const [sessionQuotaInput, setSessionQuotaInput] = useState(2);
  const [savingSession, setSavingSession] = useState(false);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [u, hist] = await Promise.all([api.admin.getUsers(), api.room.listSessions()]);
      setUsersData(u);
      setSessions(hist.sessions);
    } catch (err) {
      setToast({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memuat data.',
      });
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenUserMenuId(null);
        setOpenSessionMenuId(null);
      }
    };
    if (openUserMenuId || openSessionMenuId) {
      document.addEventListener('mousedown', onOutside);
    }
    return () => document.removeEventListener('mousedown', onOutside);
  }, [openUserMenuId, openSessionMenuId]);

  if (!user || user.role !== 'ADMIN') {
    return (
      <div className="min-h-screen bg-paper text-ink flex items-center justify-center p-6">
        <p className="text-sm font-semibold text-vermilion">Khusus Admin.</p>
      </div>
    );
  }

  const notify = (type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  // === User Handlers ===
  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = reader.result;
      if (typeof content === 'string') {
        setRawImport((prev) => (prev ? `${prev}\n${content}` : content));
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawImport.trim()) return;
    setImporting(true);
    try {
      const res = await api.admin.importUsers(rawImport);
      setRawImport('');
      setImportModalOpen(false);
      await loadAll();
      notify(
        'success',
        `+${res.addedCount} ditambahkan${res.skippedCount ? `, ${res.skippedCount} sudah ada` : ''}`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Import gagal.');
    } finally {
      setImporting(false);
    }
  };

  const handleRoleChange = async (target: AuthUser, role: UserRole) => {
    setOpenUserMenuId(null);
    if (target.role === role) return;
    try {
      await api.admin.updateRole(target.id, role);
      await loadAll();
      const label = role === 'MEMBER' ? 'Listener' : role === 'HOST' ? 'DJ' : 'Admin';
      notify('success', `${target.name} → ${label}`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal ubah role.');
    }
  };

  const handleStatusChange = async (target: AuthUser, status: UserStatus) => {
    setOpenUserMenuId(null);
    if (target.status === status) return;
    try {
      const res = await api.admin.updateStatus(target.id, status);
      await loadAll();
      if (res.temporaryPassword) {
        setTempPasswordModal({ user: target, password: res.temporaryPassword });
      } else {
        const label =
          status === 'ACTIVE'
            ? 'Aktif'
            : status === 'UNCLAIMED'
              ? 'Belum aktivasi'
              : 'Nonaktif';
        notify('success', `${target.name} → ${label}`);
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal ubah status.');
    }
  };

  const handleTempPassword = async (target: AuthUser) => {
    setOpenUserMenuId(null);
    try {
      const res = await api.admin.resetUser(target.id, 'temp_password');
      await loadAll();
      if (res.temporaryPassword) {
        setTempPasswordModal({ user: target, password: res.temporaryPassword });
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal buat password.');
    }
  };

  const handleDeleteUser = async (target: AuthUser) => {
    setOpenUserMenuId(null);
    if (!window.confirm(`Hapus ${target.email}?`)) return;
    try {
      await api.admin.deleteUser(target.id);
      await loadAll();
      notify('success', `${target.email} dihapus.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal hapus.');
    }
  };

  // === Session Handlers ===
  const openCreateSessionModal = () => {
    setSessionTitleInput(getDefaultSessionTitle());
    setSessionQuotaInput(2);
    setSessionModal({ mode: 'create' });
  };

  const openEditSessionModal = (s: SessionHistorySummary) => {
    setOpenSessionMenuId(null);
    setSessionTitleInput(s.title);
    setSessionQuotaInput(s.maxSongsPerUser);
    setSessionModal({ mode: 'edit', session: s });
  };

  const handleSaveSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionModal || !sessionTitleInput.trim()) return;
    setSavingSession(true);
    try {
      if (sessionModal.mode === 'create') {
        await api.room.createSession({
          title: sessionTitleInput.trim(),
          maxSongsPerUser: sessionQuotaInput,
        });
        notify('success', `Sesi "${sessionTitleInput.trim()}" dibuka.`);
      } else {
        await api.room.updateSession(sessionModal.session.id, {
          title: sessionTitleInput.trim(),
          maxSongsPerUser: sessionQuotaInput,
        });
        notify('success', 'Sesi diperbarui.');
      }
      setSessionModal(null);
      await loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal menyimpan sesi.');
    } finally {
      setSavingSession(false);
    }
  };

  const handleToggleLockSession = async (s: SessionHistorySummary) => {
    setOpenSessionMenuId(null);
    const nextStatus = s.status === 'LOCKED' ? 'OPEN' : 'LOCKED';
    try {
      await api.room.updateSession(s.id, { status: nextStatus });
      await loadAll();
      notify('success', nextStatus === 'LOCKED' ? 'Input sesi dikunci.' : 'Input sesi dibuka.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal mengubah status sesi.');
    }
  };

  const handleCloseSession = async (s: SessionHistorySummary) => {
    setOpenSessionMenuId(null);
    if (!window.confirm(`Tutup sesi "${s.title}"?`)) return;
    try {
      await api.room.updateSession(s.id, { status: 'CLOSED' });
      await loadAll();
      notify('success', `Sesi "${s.title}" ditutup.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal menutup sesi.');
    }
  };

  const handleDeleteSession = async (s: SessionHistorySummary) => {
    setOpenSessionMenuId(null);
    if (!window.confirm(`Hapus permanen sesi "${s.title}" beserta daftar lagu dan chat-nya?`)) {
      return;
    }
    try {
      await api.room.deleteSession(s.id);
      if (expandedSessionId === s.id) setExpandedSessionId(null);
      await loadAll();
      notify('success', `Sesi "${s.title}" dihapus.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Gagal menghapus sesi.');
    }
  };

  const handleToggleExpandSession = async (id: string) => {
    if (expandedSessionId === id) {
      setExpandedSessionId(null);
      return;
    }
    try {
      const res = await api.room.getSessionHistory(id);
      setExpandedItems(res.items);
      setExpandedSessionId(id);
    } catch {
      notify('error', 'Gagal memuat daftar lagu.');
    }
  };

  const filteredUsers = (usersData?.users || []).filter((u) => {
    const q = searchQuery.trim().toLowerCase();
    const match = !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
    if (!match) return false;
    if (statusFilter !== 'ALL' && u.status !== statusFilter) return false;
    if (roleFilter === 'DJ' && u.role !== 'HOST' && u.role !== 'ADMIN') return false;
    if (roleFilter === 'LISTENER' && u.role !== 'MEMBER') return false;
    return true;
  });

  const filteredSessions = sessions.filter((s) => {
    if (sessionFilter === 'ALL') return true;
    if (sessionFilter === 'ACTIVE') return s.status === 'OPEN' || s.status === 'LOCKED';
    return s.status === 'CLOSED';
  });

  const userStatusFilters: Array<{ key: typeof statusFilter; label: string }> = [
    { key: 'ALL', label: 'Semua' },
    { key: 'ACTIVE', label: 'Aktif' },
    { key: 'UNCLAIMED', label: 'Belum aktivasi' },
  ];

  const userRoleFilters: Array<{ key: 'DJ' | 'LISTENER'; label: string }> = [
    { key: 'DJ', label: 'DJ' },
    { key: 'LISTENER', label: 'Listener' },
  ];

  const sessionFilters: Array<{ key: typeof sessionFilter; label: string }> = [
    { key: 'ALL', label: 'Semua' },
    { key: 'ACTIVE', label: 'Aktif' },
    { key: 'CLOSED', label: 'Selesai' },
  ];

  return (
    <>
      <div className={`mx-auto max-w-4xl p-5 sm:p-8 ${hasMiniDock ? 'pb-48' : 'pb-36'} space-y-6`}>
        {/* Clean Header */}
        <h1 className="text-xl font-extrabold tracking-tight text-ink">Admin</h1>

        {/* Inline Toast */}
        {toast && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold border ${
              toast.type === 'success'
                ? 'bg-surface border-emerald-200 text-emerald-800'
                : 'bg-vermilion-soft border-vermilion/25 text-vermilion'
            }`}
          >
            {toast.text}
          </div>
        )}

        {/* Underline Tabs */}
        <div className="flex items-center gap-6 border-b border-ink/[0.09] text-xs font-bold">
          <button
            type="button"
            onClick={() => setActiveTab('users')}
            className={`pb-2.5 -mb-px border-b-2 transition focus:outline-none ${
              activeTab === 'users'
                ? 'border-ink text-ink'
                : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            Karyawan
            {usersData && (
              <span className="ml-1.5 font-mono text-[11px] font-medium text-faint">
                {usersData.stats.total}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('sessions')}
            className={`pb-2.5 -mb-px border-b-2 transition focus:outline-none ${
              activeTab === 'sessions'
                ? 'border-ink text-ink'
                : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            Sesi
            <span className="ml-1.5 font-mono text-[11px] font-medium text-faint">
              {sessions.length}
            </span>
          </button>
        </div>

        {/* === TAB 1: KARYAWAN === */}
        {activeTab === 'users' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1">
                {userStatusFilters.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setStatusFilter(f.key)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-ink/20 ${
                      statusFilter === f.key
                        ? 'bg-ink text-white'
                        : 'text-muted hover:text-ink hover:bg-subtle'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}

                <span className="h-4 w-px bg-ink/10 mx-1.5" />

                {userRoleFilters.map((f) => {
                  const active = roleFilter === f.key;
                  return (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setRoleFilter(active ? 'ALL' : f.key)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-ink/20 ${
                        active
                          ? 'bg-vermilion text-white'
                          : 'text-muted hover:text-ink hover:bg-subtle'
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-faint absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari..."
                    className="w-44 sm:w-52 rounded-xl border border-ink/10 bg-surface pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-faint focus:border-ink/35 focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setImportModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-ink hover:bg-ink/85 px-3.5 py-1.5 text-xs font-bold text-white transition shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink/25"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Import Email
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-ink/[0.08] bg-surface shadow-[0_1px_2px_rgba(22,22,20,0.03)]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-ink/[0.07] text-[11px] font-semibold text-muted">
                    <th className="py-3 pl-4 pr-3">Nama</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Role</th>
                    <th className="py-3 pl-3 pr-4 w-12" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink/[0.05]">
                  {filteredUsers.map((u) => {
                    const isMe = u.id === user.id;
                    const menuOpen = openUserMenuId === u.id;
                    return (
                      <tr key={u.id} className="hover:bg-paper/60 transition">
                        <td className="py-3 pl-4 pr-3">
                          <p className="font-semibold text-ink">
                            {u.name}
                            {isMe && <span className="ml-1.5 text-[11px] text-faint">(Kamu)</span>}
                          </p>
                          <p className="text-[11px] text-muted">{u.email}</p>
                        </td>

                        <td className="py-3 px-3">
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                u.status === 'ACTIVE'
                                  ? 'bg-emerald-500'
                                  : u.status === 'UNCLAIMED'
                                    ? 'bg-amber-500'
                                    : 'bg-vermilion'
                              }`}
                            />
                            {u.status === 'ACTIVE'
                              ? 'Aktif'
                              : u.status === 'UNCLAIMED'
                                ? 'Belum aktivasi'
                                : 'Nonaktif'}
                          </span>
                        </td>

                        <td className="py-3 px-3">
                          <span className="inline-flex items-center rounded-md bg-paper px-2 py-0.5 text-[11px] font-semibold text-ink">
                            {u.role === 'MEMBER'
                              ? 'Listener'
                              : u.role === 'HOST'
                                ? 'DJ'
                                : 'Admin'}
                          </span>
                        </td>

                        <td className="py-3 pl-3 pr-4 text-right relative">
                          {!isMe && (
                            <div
                              ref={menuOpen ? menuRef : null}
                              className="inline-block relative text-left"
                            >
                              <button
                                type="button"
                                onClick={() => setOpenUserMenuId(menuOpen ? null : u.id)}
                                className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-subtle transition focus:outline-none"
                              >
                                <MoreHorizontal className="w-4 h-4" />
                              </button>

                              {menuOpen && (
                                <div className="absolute right-0 top-8 z-30 w-48 rounded-xl bg-surface border border-ink/10 shadow-xl p-1.5 text-xs">
                                  <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-faint">
                                    Ubah Role
                                  </p>
                                  {(
                                    [
                                      { value: 'MEMBER', label: 'Listener' },
                                      { value: 'HOST', label: 'DJ' },
                                      { value: 'ADMIN', label: 'Admin' },
                                    ] as Array<{ value: UserRole; label: string }>
                                  ).map((opt) => (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      onClick={() => void handleRoleChange(u, opt.value)}
                                      className="w-full flex items-center justify-between rounded-lg px-2 py-1.5 font-medium text-ink hover:bg-paper"
                                    >
                                      <span>{opt.label}</span>
                                      {u.role === opt.value && (
                                        <Check className="w-3.5 h-3.5 text-vermilion" />
                                      )}
                                    </button>
                                  ))}

                                  <div className="my-1.5 border-t border-ink/[0.07]" />
                                  <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-faint">
                                    Ubah Status
                                  </p>
                                  {(
                                    [
                                      { value: 'ACTIVE', label: 'Aktif', dot: 'bg-emerald-500' },
                                      {
                                        value: 'UNCLAIMED',
                                        label: 'Belum aktivasi',
                                        dot: 'bg-amber-500',
                                      },
                                      {
                                        value: 'DISABLED',
                                        label: 'Nonaktif',
                                        dot: 'bg-vermilion',
                                      },
                                    ] as Array<{
                                      value: UserStatus;
                                      label: string;
                                      dot: string;
                                    }>
                                  ).map((opt) => (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      onClick={() => void handleStatusChange(u, opt.value)}
                                      className="w-full flex items-center justify-between rounded-lg px-2 py-1.5 font-medium text-ink hover:bg-paper"
                                    >
                                      <span className="inline-flex items-center gap-2">
                                        <span className={`h-1.5 w-1.5 rounded-full ${opt.dot}`} />
                                        {opt.label}
                                      </span>
                                      {u.status === opt.value && (
                                        <Check className="w-3.5 h-3.5 text-vermilion" />
                                      )}
                                    </button>
                                  ))}

                                  <div className="my-1.5 border-t border-ink/[0.07]" />
                                  <button
                                    type="button"
                                    onClick={() => void handleTempPassword(u)}
                                    className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 font-medium text-ink hover:bg-paper"
                                  >
                                    <KeyRound className="w-3.5 h-3.5 text-muted" />
                                    Password baru
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteUser(u)}
                                    className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 font-medium text-vermilion hover:bg-vermilion-soft"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    Hapus
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredUsers.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-muted">
                        Tidak ada data
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* === TAB 2: SESI === */}
        {activeTab === 'sessions' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1">
                {sessionFilters.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setSessionFilter(f.key)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-ink/20 ${
                      sessionFilter === f.key
                        ? 'bg-ink text-white'
                        : 'text-muted hover:text-ink hover:bg-subtle'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={openCreateSessionModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-ink hover:bg-ink/85 px-3.5 py-1.5 text-xs font-bold text-white transition focus:outline-none focus-visible:ring-2 focus-visible:ring-ink/25"
              >
                <Plus className="w-3.5 h-3.5" />
                Sesi Baru
              </button>
            </div>

            <div className="rounded-2xl border border-ink/[0.08] bg-surface divide-y divide-ink/[0.06] shadow-[0_1px_2px_rgba(22,22,20,0.03)]">
              {filteredSessions.length === 0 ? (
                <p className="py-10 text-center text-xs text-muted">Belum ada sesi</p>
              ) : (
                filteredSessions.map((s) => {
                  const isActive = s.status === 'OPEN' || s.status === 'LOCKED';
                  const isExpanded = expandedSessionId === s.id;
                  const menuOpen = openSessionMenuId === s.id;
                  return (
                    <div key={s.id}>
                      <div className="flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-paper/60 transition">
                        <button
                          type="button"
                          onClick={() => void handleToggleExpandSession(s.id)}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left focus:outline-none"
                        >
                          <span className="text-faint shrink-0">
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4" />
                            ) : (
                              <ChevronRight className="w-4 h-4" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-ink truncate">{s.title}</p>
                            <p className="text-[11px] text-muted mt-0.5 truncate">
                              {s.createdByName} · {formatDateShort(s.createdAt)} · maks{' '}
                              {s.maxSongsPerUser} lagu
                            </p>
                          </div>
                        </button>

                        <div className="flex items-center gap-4 shrink-0">
                          <span className="hidden sm:inline font-mono text-[11px] text-muted">
                            {s.playedSongs}/{s.totalSongs} lagu
                          </span>

                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink min-w-[76px]">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                s.status === 'OPEN'
                                  ? 'bg-emerald-500'
                                  : s.status === 'LOCKED'
                                    ? 'bg-amber-500'
                                    : 'bg-faint'
                              }`}
                            />
                            {s.status === 'OPEN'
                              ? 'Aktif'
                              : s.status === 'LOCKED'
                                ? 'Terkunci'
                                : 'Selesai'}
                          </span>

                          <div
                            ref={menuOpen ? menuRef : null}
                            className="relative text-left"
                          >
                            <button
                              type="button"
                              onClick={() => setOpenSessionMenuId(menuOpen ? null : s.id)}
                              className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-subtle transition focus:outline-none"
                            >
                              <MoreHorizontal className="w-4 h-4" />
                            </button>

                            {menuOpen && (
                              <div className="absolute right-0 top-8 z-30 w-44 rounded-xl bg-surface border border-ink/10 shadow-xl p-1 text-xs">
                                <button
                                  type="button"
                                  onClick={() => openEditSessionModal(s)}
                                  className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 font-medium text-ink hover:bg-paper"
                                >
                                  <Pencil className="w-3.5 h-3.5 text-muted" />
                                  Edit sesi
                                </button>

                                {isActive && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => void handleToggleLockSession(s)}
                                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 font-medium text-ink hover:bg-paper"
                                    >
                                      {s.status === 'LOCKED' ? (
                                        <>
                                          <Unlock className="w-3.5 h-3.5 text-muted" />
                                          Buka input
                                        </>
                                      ) : (
                                        <>
                                          <Lock className="w-3.5 h-3.5 text-muted" />
                                          Kunci input
                                        </>
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleCloseSession(s)}
                                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 font-medium text-ink hover:bg-paper"
                                    >
                                      <Power className="w-3.5 h-3.5 text-muted" />
                                      Tutup sesi
                                    </button>
                                  </>
                                )}

                                <div className="my-1 border-t border-ink/[0.07]" />
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteSession(s)}
                                  className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 font-medium text-vermilion hover:bg-vermilion-soft"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Hapus sesi
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="bg-paper px-10 py-3 space-y-1.5 border-t border-ink/[0.05]">
                          {expandedItems.length === 0 ? (
                            <p className="text-xs text-muted">Belum ada lagu</p>
                          ) : (
                            expandedItems.map((item, idx) => (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-2 text-xs py-0.5"
                              >
                                <span className="truncate text-ink">
                                  <span className="font-mono text-faint mr-2">{idx + 1}.</span>
                                  {item.title}{' '}
                                  <span className="text-muted">· {item.requestedByName}</span>
                                </span>
                                <span className="font-mono text-[10px] text-faint shrink-0">
                                  {item.status}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Create / Edit Session Modal */}
      {sessionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-ink/10 bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-extrabold text-ink">
                {sessionModal.mode === 'create' ? 'Sesi Baru' : 'Edit Sesi'}
              </h3>
              <button
                type="button"
                onClick={() => setSessionModal(null)}
                className="p-1 text-muted hover:text-ink"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveSession} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-ink mb-1.5">Nama Sesi</label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={sessionTitleInput}
                  onChange={(e) => setSessionTitleInput(e.target.value)}
                  placeholder="Jumat Sore Santai"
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
                  value={sessionQuotaInput}
                  onChange={(e) => setSessionQuotaInput(Number(e.target.value))}
                  className="w-full rounded-xl border border-ink/15 bg-paper px-3.5 py-2.5 text-sm font-mono text-ink focus:bg-surface focus:border-ink/40 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSessionModal(null)}
                  className="rounded-xl border border-ink/10 px-4 py-2 text-xs font-semibold text-muted hover:text-ink hover:bg-paper"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingSession}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-ink hover:bg-ink/85 disabled:opacity-50 px-4 py-2 text-xs font-bold text-white"
                >
                  {savingSession && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {sessionModal.mode === 'create' ? 'Buka Sesi' : 'Simpan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import Email Modal */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-ink/10 bg-surface p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-ink">Import Email</h3>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1 text-muted hover:text-ink"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleImport} className="space-y-3.5">
              <textarea
                rows={6}
                autoFocus
                value={rawImport}
                onChange={(e) => setRawImport(e.target.value)}
                placeholder={'budi@kantor.com\nSiti, siti@kantor.com\nAndi <andi@kantor.com>; Dewi <dewi@kantor.com>'}
                className="w-full rounded-xl border border-ink/15 bg-paper p-3 text-xs font-mono text-ink placeholder:text-faint focus:bg-surface focus:border-ink/40 focus:outline-none"
              />

              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 rounded-xl bg-paper hover:bg-subtle px-3 py-2 text-xs font-semibold text-ink cursor-pointer transition">
                  <Upload className="w-3.5 h-3.5" />
                  Upload CSV
                  <input
                    type="file"
                    accept=".csv,.txt"
                    onChange={handleCsvUpload}
                    className="hidden"
                  />
                </label>

                <button
                  type="submit"
                  disabled={importing || !rawImport.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-ink hover:bg-ink/85 disabled:opacity-35 px-4 py-2 text-xs font-bold text-white transition"
                >
                  {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Tambahkan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Temporary Password Modal */}
      {tempPasswordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-ink/10 bg-surface p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-ink">Password Sementara</h3>
              <button
                type="button"
                onClick={() => setTempPasswordModal(null)}
                className="p-1 text-muted hover:text-ink"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-muted">{tempPasswordModal.user.email}</p>
            <div className="rounded-xl bg-paper border border-ink/10 p-4 text-center">
              <p className="font-mono text-xl font-extrabold tracking-wider text-vermilion select-all">
                {tempPasswordModal.password}
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                const msg = `Sumet Sound: ${window.location.origin}\nEmail: ${tempPasswordModal.user.email}\nPassword: ${tempPasswordModal.password}`;
                await navigator.clipboard.writeText(msg);
                setCopiedTempPass(true);
                setTimeout(() => setCopiedTempPass(false), 2000);
              }}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-ink hover:bg-ink/85 py-2.5 text-xs font-bold text-white transition"
            >
              {copiedTempPass ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" />
                  Tersalin
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  Copy untuk Teams
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
