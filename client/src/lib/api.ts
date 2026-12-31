import type {
  AdminSettings,
  AdminUsersResponse,
  AuthUser,
  EnrichedQueueItem,
  GiphyGifItem,
  RoomSnapshot,
  SessionHistorySummary,
  SessionStatus,
  UserRole,
  UserStatus,
  YouTubePreviewMeta,
  YouTubeSearchResult,
} from '../types';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
    ...init,
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    throw new ApiError(
      (typeof data.error === 'string' && data.error) || `Request gagal (${res.status})`,
      res.status,
      typeof data.code === 'string' ? data.code : undefined
    );
  }

  return data as T;
}

export const api = {
  auth: {
    me: () => request<{ user: AuthUser }>('/api/auth/me'),
    login: (payload: { email: string; password: string }) =>
      request<{ user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    activate: (payload: {
      email: string;
      name?: string;
      password: string;
    }) =>
      request<{ user: AuthUser }>('/api/auth/activate', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
    updateProfile: (payload: {
      name?: string;
      currentPassword?: string;
      newPassword?: string;
    }) =>
      request<{ user: AuthUser }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    forgotPassword: (email: string) =>
      request<{ ok: boolean; message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
    resetPassword: (payload: { email: string; code: string; newPassword: string }) =>
      request<{ user: AuthUser }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  },

  room: {
    get: () => request<RoomSnapshot>('/api/room'),
    listSessions: () => request<{ sessions: SessionHistorySummary[] }>('/api/sessions'),
    getSessionHistory: (id: string) =>
      request<{ session: SessionHistorySummary; items: EnrichedQueueItem[] }>(
        `/api/sessions/${id}/history`
      ),
    createSession: (payload: { title: string; maxSongsPerUser: number }) =>
      request<RoomSnapshot>('/api/sessions', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    updateSession: (
      id: string,
      payload: { title?: string; status?: SessionStatus; maxSongsPerUser?: number }
    ) =>
      request<RoomSnapshot>(`/api/sessions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    deleteSession: (id: string) =>
      request<{ ok: boolean }>(`/api/sessions/${id}`, { method: 'DELETE' }),
    searchSongs: (q: string) =>
      request<{ results: YouTubeSearchResult[] }>(
        `/api/queue/search?q=${encodeURIComponent(q)}`
      ),
    previewSong: (url: string) =>
      request<{ metadata: YouTubePreviewMeta }>('/api/queue/preview', {
        method: 'POST',
        body: JSON.stringify({ url }),
      }),
    addSong: (payload: {
      url: string;
      title?: string;
      channelName?: string;
      durationSec?: number | null;
    }) =>
      request<{ item: EnrichedQueueItem }>('/api/queue', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    deleteSong: (id: string) =>
      request<{ ok: boolean }>(`/api/queue/${id}`, { method: 'DELETE' }),
    reorderQueue: (orderedIds: string[]) =>
      request<{ ok: boolean }>('/api/queue/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ orderedIds }),
      }),
    play: () => request<RoomSnapshot>('/api/playback/play', { method: 'POST' }),
    pause: () => request<RoomSnapshot>('/api/playback/pause', { method: 'POST' }),
    skip: () => request<RoomSnapshot>('/api/playback/skip', { method: 'POST' }),
    seek: (positionSec: number) =>
      request<RoomSnapshot>('/api/playback/seek', {
        method: 'POST',
        body: JSON.stringify({ positionSec }),
      }),
    playItem: (id: string) =>
      request<RoomSnapshot>(`/api/playback/play-item/${id}`, { method: 'POST' }),
    voteSkip: () =>
      request<{ skipped: boolean; snapshot: RoomSnapshot }>('/api/playback/vote-skip', {
        method: 'POST',
      }),
    uploadChatImage: (dataUrl: string) =>
      request<{ imageUrl: string }>('/api/chat/image', {
        method: 'POST',
        body: JSON.stringify({ dataUrl }),
      }),
    searchGifs: (q?: string) =>
      request<{ items: GiphyGifItem[] }>(
        q?.trim() ? `/api/chat/gifs?q=${encodeURIComponent(q.trim())}` : '/api/chat/gifs'
      ),
  },

  admin: {
    getSettings: () => request<AdminSettings>('/api/admin/settings'),
    updateSettings: (payload: { officeJoinCode?: string; registrationEnabled?: boolean }) =>
      request<AdminSettings>('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    getUsers: () => request<AdminUsersResponse>('/api/admin/users'),
    importUsers: (rawText: string) =>
      request<{
        addedCount: number;
        skippedCount: number;
        invalidCount: number;
        added: Array<{ email: string; name: string }>;
        skippedExisting: string[];
        invalid: string[];
      }>('/api/admin/users/import', {
        method: 'POST',
        body: JSON.stringify({ rawText }),
      }),
    updateRole: (id: string, role: UserRole) =>
      request<{ user: AuthUser }>(`/api/admin/users/${id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }),
    updateStatus: (id: string, status: UserStatus) =>
      request<{ user: AuthUser; temporaryPassword?: string }>(`/api/admin/users/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    resetUser: (id: string, mode: 'unclaim' | 'temp_password') =>
      request<{ user: AuthUser; mode: string; temporaryPassword?: string }>(
        `/api/admin/users/${id}/reset`,
        {
          method: 'POST',
          body: JSON.stringify({ mode }),
        }
      ),
    deleteUser: (id: string) =>
      request<{ ok: boolean }>(`/api/admin/users/${id}`, { method: 'DELETE' }),
  },
};
