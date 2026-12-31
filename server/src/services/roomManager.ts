import crypto from 'node:crypto';
import type { Server } from 'socket.io';
import { asc, desc, eq, inArray } from 'drizzle-orm';
import { db, sqlite } from '../db/index.js';
import {
  chatMessages,
  queueItems,
  sessions,
  users,
  type QueueItemStatus,
  type SessionStatus,
  type UserRole,
} from '../db/schema.js';
import type { AuthUser } from '../middleware/auth.js';

export interface OnlinePresence {
  socketId: string;
  userId: string;
  name: string;
  role: UserRole;
  isTvMode: boolean;
}

export interface EnrichedQueueItem {
  id: string;
  sessionId: string;
  requestedBy: string;
  requestedByName: string;
  youtubeVideoId: string;
  youtubeUrl: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  durationSec: number | null;
  position: number;
  status: QueueItemStatus;
  errorReason: string | null;
  createdAt: number;
}

export interface ChatReplyPreview {
  id: string;
  userName: string;
  message: string;
  hasImage: boolean;
}

export interface EnrichedChatMessage {
  id: string;
  sessionId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  message: string;
  imageUrl: string | null;
  replyTo: ChatReplyPreview | null;
  createdAt: number;
}

export interface RoomSnapshot {
  serverTimeMs: number;
  session: {
    id: string;
    title: string;
    status: SessionStatus;
    maxSongsPerUser: number;
    createdBy: string;
    createdByName: string;
    currentItemId: string | null;
    playbackStatus: 'IDLE' | 'PLAYING' | 'PAUSED';
    playbackStartedAtMs: number | null;
    playbackPausedAtSec: number;
    createdAt: number;
    closedAt: number | null;
  } | null;
  queue: EnrichedQueueItem[];
  chat: EnrichedChatMessage[];
  onlineUsers: Array<{
    userId: string;
    name: string;
    role: UserRole;
    connections: number;
    hasTv: boolean;
  }>;
  mentionUsers: Array<{
    userId: string;
    name: string;
    role: UserRole;
    online: boolean;
  }>;
  skipVotes: {
    itemId: string | null;
    count: number;
    required: number;
    voterIds: string[];
  };
  userQuotaCounts: Record<string, number>;
}

const QUOTA_COUNTED_STATUSES: QueueItemStatus[] = ['QUEUED', 'PLAYING', 'PLAYED', 'SKIPPED'];

const ALLOWED_REACTION_EMOJIS = new Set([
  // Musik & Vibes
  '🔥', '🎸', '🎵', '🎶', '🎧', '🎤', '🥁', '🎹', '🎺', '🎷', '🎻', '🔊', '📻', '💃', '🕺', '⚡',
  '✨', '💥', '🌟', '🪩', '🎙️', '🎼', '🎚️', '🎛️',
  // Ekspresi
  '😂', '🤣', '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '😍', '🥰', '🤩', '🥳', '😎', '🤓',
  '🤯', '😱', '😭', '😢', '🥺', '🥹', '😤', '😡', '🤬', '😮‍💨', '😴', '🥱', '🫠', '🫡', '🤔', '🤨',
  '😏', '😬', '🫣', '🤭', '🤫', '🥴', '😵‍💫', '🤒',
  // Kocak & Meme
  '💀', '☠️', '🤡', '💩', '🗿', '👻', '👽', '🤖', '🐸', '🐒', '🦆', '🐐', '🐍', '🦖', '💅', '🍿',
  '🚩', '🧠', '🪦', '🆘', '👀', '👁️', '🫠', '🙃',
  // Gestur & Apresiasi
  '👏', '🙌', '🫶', '👍', '👎', '👌', '✌️', '🤞', '🤟', '🤘', '🤙', '💪', '🙏', '🤝', '👊', '💯',
  '🚀', '👑', '🏆', '🥇', '🎯', '🎉', '🎊', '🎈',
  // Santai & Kantor
  '☕', '🧋', '🍵', '🍺', '🍻', '🥂', '🍕', '🍔', '🍟', '🍜', '🍗', '🍩', '🍰', '💻', '⌨️', '🔋',
  '🔌', '🛌', '🏃', '💸', '📈', '📉', '✅', '❌',
]);

class RoomManager {
  private io: Server | null = null;
  private presence = new Map<string, OnlinePresence>();
  private autoAdvanceTimer: NodeJS.Timeout | null = null;
  private embedErrorReports = new Map<string, Set<string>>(); // itemId -> Set<userId>
  private skipVotes = new Set<string>(); // userId set for active currentItemId

  attachIO(io: Server): void {
    this.io = io;
    this.rearmAutoAdvanceTimer();
  }

  addPresence(info: OnlinePresence): void {
    this.presence.set(info.socketId, info);
    this.broadcastPresence();
  }

  removePresence(socketId: string): void {
    if (this.presence.delete(socketId)) {
      this.broadcastPresence();
    }
  }

  getOnlineUsers(): RoomSnapshot['onlineUsers'] {
    const grouped = new Map<
      string,
      { userId: string; name: string; role: UserRole; connections: number; hasTv: boolean }
    >();
    for (const p of this.presence.values()) {
      const existing = grouped.get(p.userId);
      if (existing) {
        existing.connections += 1;
        existing.hasTv = existing.hasTv || p.isTvMode;
      } else {
        grouped.set(p.userId, {
          userId: p.userId,
          name: p.name,
          role: p.role,
          connections: 1,
          hasTv: p.isTvMode,
        });
      }
    }
    return Array.from(grouped.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  broadcastPresence(): void {
    if (!this.io) return;
    const onlineUsers = this.getOnlineUsers();
    const active = this.getActiveSessionRow();
    const voterIds = active?.currentItemId ? Array.from(this.skipVotes) : [];
    this.io.emit('room:presence', {
      onlineUsers,
      mentionUsers: this.getMentionDirectory(onlineUsers),
      skipVotes: {
        itemId: active?.currentItemId || null,
        count: voterIds.length,
        required: this.getSkipRequired(onlineUsers.length),
        voterIds,
      },
    });
  }

  broadcastState(): void {
    if (!this.io) return;
    this.io.emit('room:state', this.getRoomSnapshot());
  }

  broadcastToast(level: 'info' | 'warning' | 'success' | 'error', message: string): void {
    if (!this.io) return;
    this.io.emit('room:toast', { level, message, at: Date.now() });
  }

  getActiveSessionRow() {
    return db
      .select()
      .from(sessions)
      .where(inArray(sessions.status, ['OPEN', 'LOCKED']))
      .orderBy(desc(sessions.createdAt))
      .get();
  }

  getSkipRequired(onlineCount: number): number {
    return Math.max(2, Math.ceil(onlineCount / 2));
  }

  getMentionDirectory(onlineUsers: RoomSnapshot['onlineUsers']): RoomSnapshot['mentionUsers'] {
    const onlineSet = new Set(onlineUsers.map((u) => u.userId));
    const activeRows = db
      .select({ id: users.id, name: users.name, role: users.role })
      .from(users)
      .where(eq(users.status, 'ACTIVE'))
      .all();

    return activeRows
      .map((u) => ({
        userId: u.id,
        name: u.name,
        role: u.role,
        online: onlineSet.has(u.id),
      }))
      .sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }

  getRoomSnapshot(): RoomSnapshot {
    const active = this.getActiveSessionRow();
    const onlineUsers = this.getOnlineUsers();
    const mentionUsers = this.getMentionDirectory(onlineUsers);
    const required = this.getSkipRequired(onlineUsers.length);

    if (!active) {
      return {
        serverTimeMs: Date.now(),
        session: null,
        queue: [],
        chat: [],
        onlineUsers,
        mentionUsers,
        skipVotes: { itemId: null, count: 0, required, voterIds: [] },
        userQuotaCounts: {},
      };
    }

    const creator = db.select().from(users).where(eq(users.id, active.createdBy)).get();

    const queueRows = db
      .select({
        item: queueItems,
        requesterName: users.name,
      })
      .from(queueItems)
      .innerJoin(users, eq(queueItems.requestedBy, users.id))
      .where(eq(queueItems.sessionId, active.id))
      .orderBy(asc(queueItems.position), asc(queueItems.createdAt))
      .all();

    const userQuotaCounts: Record<string, number> = {};
    const queue: EnrichedQueueItem[] = queueRows.map(({ item, requesterName }) => {
      if (QUOTA_COUNTED_STATUSES.includes(item.status)) {
        userQuotaCounts[item.requestedBy] = (userQuotaCounts[item.requestedBy] || 0) + 1;
      }
      return {
        ...item,
        requestedByName: requesterName,
      };
    });

    const chatRows = db
      .select({
        msg: chatMessages,
        userName: users.name,
        userRole: users.role,
      })
      .from(chatMessages)
      .innerJoin(users, eq(chatMessages.userId, users.id))
      .where(eq(chatMessages.sessionId, active.id))
      .orderBy(desc(chatMessages.createdAt))
      .limit(100)
      .all()
      .reverse();

    const rawMap = new Map<string, ChatReplyPreview>();
    for (const { msg, userName } of chatRows) {
      rawMap.set(msg.id, {
        id: msg.id,
        userName,
        message: msg.message.slice(0, 120),
        hasImage: Boolean(msg.imageUrl),
      });
    }

    const missingReplyIds = Array.from(
      new Set(
        chatRows
          .map(({ msg }) => msg.replyToId)
          .filter((rid): rid is string => Boolean(rid && !rawMap.has(rid)))
      )
    );

    if (missingReplyIds.length > 0) {
      const olderRows = db
        .select({
          msg: chatMessages,
          userName: users.name,
        })
        .from(chatMessages)
        .innerJoin(users, eq(chatMessages.userId, users.id))
        .where(inArray(chatMessages.id, missingReplyIds))
        .all();
      for (const { msg, userName } of olderRows) {
        if (msg.sessionId === active.id) {
          rawMap.set(msg.id, {
            id: msg.id,
            userName,
            message: msg.message.slice(0, 120),
            hasImage: Boolean(msg.imageUrl),
          });
        }
      }
    }

    const chat: EnrichedChatMessage[] = chatRows.map(({ msg, userName, userRole }) => ({
      id: msg.id,
      sessionId: msg.sessionId,
      userId: msg.userId,
      userName,
      userRole,
      message: msg.message,
      imageUrl: msg.imageUrl || null,
      replyTo: msg.replyToId ? rawMap.get(msg.replyToId) || null : null,
      createdAt: msg.createdAt,
    }));

    const voterIds = active.currentItemId ? Array.from(this.skipVotes) : [];

    return {
      serverTimeMs: Date.now(),
      session: {
        ...active,
        createdByName: creator?.name || 'Host',
      },
      queue,
      chat,
      onlineUsers,
      mentionUsers,
      skipVotes: {
        itemId: active.currentItemId,
        count: voterIds.length,
        required,
        voterIds,
      },
      userQuotaCounts,
    };
  }

  private clearAutoAdvanceTimer(): void {
    if (this.autoAdvanceTimer) {
      clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
  }

  rearmAutoAdvanceTimer(): void {
    this.clearAutoAdvanceTimer();
    const active = this.getActiveSessionRow();
    if (!active || active.playbackStatus !== 'PLAYING' || !active.currentItemId || !active.playbackStartedAtMs) {
      return;
    }

    const currentItem = db
      .select()
      .from(queueItems)
      .where(eq(queueItems.id, active.currentItemId))
      .get();

    if (!currentItem || !currentItem.durationSec || currentItem.durationSec <= 0) {
      return;
    }

    const elapsedMs = Date.now() - active.playbackStartedAtMs;
    // Add 2.5s grace so client player ENDED event arrives naturally first,
    // while server timer guarantees advancement even if Host tab is throttled.
    const remainingMs = currentItem.durationSec * 1000 - elapsedMs + 2500;
    const delayMs = Math.max(500, remainingMs);
    const expectedItemId = currentItem.id;

    this.autoAdvanceTimer = setTimeout(() => {
      const latest = this.getActiveSessionRow();
      if (
        latest &&
        latest.id === active.id &&
        latest.playbackStatus === 'PLAYING' &&
        latest.currentItemId === expectedItemId
      ) {
        this.skipToNext('PLAYED');
      }
    }, delayMs);
  }

  createSession(createdBy: AuthUser, title: string, maxSongsPerUser: number) {
    const now = Date.now();
    const newId = crypto.randomUUID();

    const tx = sqlite.transaction(() => {
      // Close any previously active session so only one session is live at a time
      sqlite
        .prepare(
          `UPDATE sessions
           SET status = 'CLOSED', playback_status = 'IDLE', playback_started_at_ms = NULL, closed_at = ?
           WHERE status IN ('OPEN', 'LOCKED')`
        )
        .run(now);

      sqlite
        .prepare(
          `INSERT INTO sessions (
            id, title, status, max_songs_per_user, created_by,
            current_item_id, playback_status, playback_started_at_ms, playback_paused_at_sec, created_at
          ) VALUES (?, ?, 'OPEN', ?, ?, NULL, 'IDLE', NULL, 0, ?)`
        )
        .run(newId, title, maxSongsPerUser, createdBy.id, now);
    });
    tx();

    this.clearAutoAdvanceTimer();
    this.embedErrorReports.clear();
    this.skipVotes.clear();
    this.broadcastState();
    this.broadcastToast('success', `Sesi baru "${title}" dibuka oleh ${createdBy.name}! Kuota reset ke 0/${maxSongsPerUser}.`);
    return this.getRoomSnapshot();
  }

  updateSession(
    sessionId: string,
    updates: { title?: string; status?: SessionStatus; maxSongsPerUser?: number }
  ) {
    const session = db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
    if (!session) throw new Error('Sesi tidak ditemukan.');

    const patch: Partial<typeof sessions.$inferInsert> = {};
    if (updates.title !== undefined) patch.title = updates.title;
    if (updates.maxSongsPerUser !== undefined) patch.maxSongsPerUser = updates.maxSongsPerUser;
    if (updates.status !== undefined) {
      patch.status = updates.status;
      if (updates.status === 'CLOSED') {
        patch.playbackStatus = 'IDLE';
        patch.playbackStartedAtMs = null;
        patch.closedAt = Date.now();
        this.clearAutoAdvanceTimer();
        this.skipVotes.clear();
      }
    }

    db.update(sessions).set(patch).where(eq(sessions.id, sessionId)).run();
    this.broadcastState();
    return this.getRoomSnapshot();
  }

  deleteSession(sessionId: string): void {
    const existing = db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
    if (!existing) {
      const err = new Error('Sesi tidak ditemukan.');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    const wasActive = existing.status === 'OPEN' || existing.status === 'LOCKED';
    if (wasActive) {
      this.clearAutoAdvanceTimer();
      this.embedErrorReports.clear();
      this.skipVotes.clear();
    }

    db.delete(sessions).where(eq(sessions.id, sessionId)).run();
    if (wasActive) {
      this.broadcastState();
    }
  }

  addSongToActiveSession(
    user: AuthUser,
    meta: {
      videoId: string;
      canonicalUrl: string;
      title: string;
      channelName: string;
      thumbnailUrl: string;
      durationSec: number | null;
    }
  ): EnrichedQueueItem {
    const now = Date.now();
    const itemId = crypto.randomUUID();

    // Atomic transaction guarantees quota & duplicate safety under concurrent clicks
    const tx = sqlite.transaction(() => {
      const active = sqlite
        .prepare(
          `SELECT id, status, max_songs_per_user as maxSongsPerUser
           FROM sessions
           WHERE status IN ('OPEN', 'LOCKED')
           ORDER BY created_at DESC LIMIT 1`
        )
        .get() as { id: string; status: SessionStatus; maxSongsPerUser: number } | undefined;

      if (!active) {
        const err = new Error('Belum ada sesi aktif. Tunggu Host membuka sesi baru.');
        (err as Error & { statusCode?: number }).statusCode = 400;
        throw err;
      }

      if (active.status === 'LOCKED' && user.role === 'MEMBER') {
        const err = new Error('Input lagu sedang dikunci oleh Host untuk sesi ini.');
        (err as Error & { statusCode?: number }).statusCode = 403;
        throw err;
      }

      const duplicate = sqlite
        .prepare(
          `SELECT id FROM queue_items
           WHERE session_id = ? AND youtube_video_id = ?
             AND status IN ('QUEUED', 'PLAYING', 'PLAYED', 'SKIPPED')
           LIMIT 1`
        )
        .get(active.id, meta.videoId);

      if (duplicate) {
        const err = new Error('Lagu ini sudah pernah dimasukkan di sesi ini. Pilih lagu lain ya!');
        (err as Error & { statusCode?: number }).statusCode = 409;
        throw err;
      }

      const countRow = sqlite
        .prepare(
          `SELECT COUNT(*) as count FROM queue_items
           WHERE session_id = ? AND requested_by = ?
             AND status IN ('QUEUED', 'PLAYING', 'PLAYED', 'SKIPPED')`
        )
        .get(active.id, user.id) as { count: number };

      if (countRow.count >= active.maxSongsPerUser) {
        const err = new Error(
          `Kuota lagu kamu di sesi ini sudah penuh (${countRow.count}/${active.maxSongsPerUser}). Tunggu sesi berikutnya atau hapus lagu kamu yang belum diputar.`
        );
        (err as Error & { statusCode?: number }).statusCode = 409;
        throw err;
      }

      const maxPosRow = sqlite
        .prepare('SELECT COALESCE(MAX(position), 0) as maxPos FROM queue_items WHERE session_id = ?')
        .get(active.id) as { maxPos: number };

      const nextPos = maxPosRow.maxPos + 1;

      sqlite
        .prepare(
          `INSERT INTO queue_items (
            id, session_id, requested_by, youtube_video_id, youtube_url,
            title, channel_name, thumbnail_url, duration_sec, position, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?)`
        )
        .run(
          itemId,
          active.id,
          user.id,
          meta.videoId,
          meta.canonicalUrl,
          meta.title,
          meta.channelName,
          meta.thumbnailUrl,
          meta.durationSec,
          nextPos,
          now
        );

      return active.id;
    });

    const sessionId = tx();
    const inserted = db.select().from(queueItems).where(eq(queueItems.id, itemId)).get()!;
    this.broadcastState();
    return {
      ...inserted,
      sessionId,
      requestedByName: user.name,
    };
  }

  deleteQueueItem(user: AuthUser, itemId: string): void {
    const item = db.select().from(queueItems).where(eq(queueItems.id, itemId)).get();
    if (!item) {
      const err = new Error('Lagu tidak ditemukan.');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    const isHost = user.role === 'ADMIN' || user.role === 'HOST';
    if (!isHost && item.requestedBy !== user.id) {
      const err = new Error('Kamu hanya bisa menghapus lagu yang kamu tambahkan sendiri.');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }

    if (item.status !== 'QUEUED') {
      const err = new Error(
        item.status === 'PLAYING'
          ? 'Lagu sedang diputar. Gunakan tombol Skip untuk melewati lagu ini.'
          : 'Lagu yang sudah diputar tidak bisa dihapus.'
      );
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    db.delete(queueItems).where(eq(queueItems.id, item.id)).run();
    this.broadcastState();
  }

  reorderQueue(orderedQueuedIds: string[]): void {
    const active = this.getActiveSessionRow();
    if (!active) throw new Error('Tidak ada sesi aktif.');

    const existingQueued = db
      .select()
      .from(queueItems)
      .where(eq(queueItems.sessionId, active.id))
      .all()
      .filter((i) => i.status === 'QUEUED');

    const existingMap = new Map(existingQueued.map((i) => [i.id, i]));
    const orderedValid = orderedQueuedIds.filter((id) => existingMap.has(id));
    // Preserve any queued items not included in payload at the end
    for (const item of existingQueued) {
      if (!orderedValid.includes(item.id)) {
        orderedValid.push(item.id);
      }
    }

    const maxNonQueuedPos = sqlite
      .prepare(
        `SELECT COALESCE(MAX(position), 0) as maxPos
         FROM queue_items WHERE session_id = ? AND status != 'QUEUED'`
      )
      .get(active.id) as { maxPos: number };

    const updateStmt = sqlite.prepare('UPDATE queue_items SET position = ? WHERE id = ?');
    const tx = sqlite.transaction(() => {
      orderedValid.forEach((id, idx) => {
        updateStmt.run(maxNonQueuedPos.maxPos + idx + 1, id);
      });
    });
    tx();

    this.broadcastState();
  }

  startOrResumePlayback(): RoomSnapshot {
    const active = this.getActiveSessionRow();
    if (!active) {
      const err = new Error('Belum ada sesi aktif.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    if (active.playbackStatus === 'PLAYING' && active.currentItemId) {
      return this.getRoomSnapshot();
    }

    const now = Date.now();

    // Resume paused track
    if (active.playbackStatus === 'PAUSED' && active.currentItemId) {
      const startedAtMs = now - Math.round((active.playbackPausedAtSec || 0) * 1000);
      db.update(sessions)
        .set({
          playbackStatus: 'PLAYING',
          playbackStartedAtMs: startedAtMs,
        })
        .where(eq(sessions.id, active.id))
        .run();

      this.rearmAutoAdvanceTimer();
      this.broadcastState();
      return this.getRoomSnapshot();
    }

    // Start first QUEUED track
    const nextTrack = sqlite
      .prepare(
        `SELECT id FROM queue_items
         WHERE session_id = ? AND status = 'QUEUED'
         ORDER BY position ASC, created_at ASC LIMIT 1`
      )
      .get(active.id) as { id: string } | undefined;

    if (!nextTrack) {
      const err = new Error('Antrean masih kosong. Tambahkan minimal 1 lagu YouTube dulu.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    const tx = sqlite.transaction(() => {
      sqlite.prepare(`UPDATE queue_items SET status = 'PLAYING' WHERE id = ?`).run(nextTrack.id);
      sqlite
        .prepare(
          `UPDATE sessions
           SET current_item_id = ?, playback_status = 'PLAYING',
               playback_started_at_ms = ?, playback_paused_at_sec = 0
           WHERE id = ?`
        )
        .run(nextTrack.id, now, active.id);
    });
    tx();

    this.embedErrorReports.delete(nextTrack.id);
    this.skipVotes.clear();
    this.rearmAutoAdvanceTimer();
    this.broadcastState();
    return this.getRoomSnapshot();
  }

  pausePlayback(): RoomSnapshot {
    const active = this.getActiveSessionRow();
    if (!active || active.playbackStatus !== 'PLAYING' || !active.playbackStartedAtMs) {
      return this.getRoomSnapshot();
    }

    const elapsedSec = Math.max(0, (Date.now() - active.playbackStartedAtMs) / 1000);
    db.update(sessions)
      .set({
        playbackStatus: 'PAUSED',
        playbackStartedAtMs: null,
        playbackPausedAtSec: elapsedSec,
      })
      .where(eq(sessions.id, active.id))
      .run();

    this.clearAutoAdvanceTimer();
    this.broadcastState();
    return this.getRoomSnapshot();
  }

  seekPlayback(positionSec: number): RoomSnapshot {
    const active = this.getActiveSessionRow();
    if (!active || !active.currentItemId) return this.getRoomSnapshot();

    const currentItem = db
      .select()
      .from(queueItems)
      .where(eq(queueItems.id, active.currentItemId))
      .get();

    const maxSec = currentItem?.durationSec ? Math.max(0, currentItem.durationSec - 1) : 86400;
    const clamped = Math.max(0, Math.min(positionSec, maxSec));

    if (active.playbackStatus === 'PLAYING') {
      const startedAtMs = Date.now() - Math.round(clamped * 1000);
      db.update(sessions)
        .set({
          playbackStartedAtMs: startedAtMs,
          playbackPausedAtSec: clamped,
        })
        .where(eq(sessions.id, active.id))
        .run();
      this.rearmAutoAdvanceTimer();
    } else {
      db.update(sessions)
        .set({ playbackPausedAtSec: clamped })
        .where(eq(sessions.id, active.id))
        .run();
    }

    this.broadcastState();
    return this.getRoomSnapshot();
  }

  playSpecificItem(itemId: string): RoomSnapshot {
    const active = this.getActiveSessionRow();
    if (!active) throw new Error('Belum ada sesi aktif.');

    const target = db.select().from(queueItems).where(eq(queueItems.id, itemId)).get();
    if (!target || target.sessionId !== active.id) {
      const err = new Error('Lagu tidak ditemukan di sesi aktif.');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }

    const now = Date.now();
    const tx = sqlite.transaction(() => {
      if (active.currentItemId && active.currentItemId !== target.id) {
        sqlite
          .prepare(`UPDATE queue_items SET status = 'SKIPPED' WHERE id = ? AND status = 'PLAYING'`)
          .run(active.currentItemId);
      }
      sqlite.prepare(`UPDATE queue_items SET status = 'PLAYING' WHERE id = ?`).run(target.id);
      sqlite
        .prepare(
          `UPDATE sessions
           SET current_item_id = ?, playback_status = 'PLAYING',
               playback_started_at_ms = ?, playback_paused_at_sec = 0
           WHERE id = ?`
        )
        .run(target.id, now, active.id);
    });
    tx();

    this.embedErrorReports.delete(target.id);
    this.skipVotes.clear();
    this.rearmAutoAdvanceTimer();
    this.broadcastState();
    return this.getRoomSnapshot();
  }

  skipToNext(
    finishStatus: 'PLAYED' | 'SKIPPED' | 'ERROR_UNEMBEDDABLE' = 'SKIPPED',
    errorReason?: string
  ): RoomSnapshot {
    const active = this.getActiveSessionRow();
    if (!active) return this.getRoomSnapshot();

    let skippedTitle = '';
    const now = Date.now();

    const tx = sqlite.transaction(() => {
      if (active.currentItemId) {
        const cur = sqlite
          .prepare('SELECT title FROM queue_items WHERE id = ?')
          .get(active.currentItemId) as { title: string } | undefined;
        skippedTitle = cur?.title || '';

        sqlite
          .prepare(`UPDATE queue_items SET status = ?, error_reason = ? WHERE id = ?`)
          .run(finishStatus, errorReason || null, active.currentItemId);
      }

      const nextTrack = sqlite
        .prepare(
          `SELECT id FROM queue_items
           WHERE session_id = ? AND status = 'QUEUED'
           ORDER BY position ASC, created_at ASC LIMIT 1`
        )
        .get(active.id) as { id: string } | undefined;

      if (nextTrack) {
        sqlite.prepare(`UPDATE queue_items SET status = 'PLAYING' WHERE id = ?`).run(nextTrack.id);
        sqlite
          .prepare(
            `UPDATE sessions
             SET current_item_id = ?, playback_status = 'PLAYING',
                 playback_started_at_ms = ?, playback_paused_at_sec = 0
             WHERE id = ?`
          )
          .run(nextTrack.id, now, active.id);
        return nextTrack.id;
      }

      sqlite
        .prepare(
          `UPDATE sessions
           SET current_item_id = NULL, playback_status = 'IDLE',
               playback_started_at_ms = NULL, playback_paused_at_sec = 0
           WHERE id = ?`
        )
        .run(active.id);
      return null;
    });

    const nextId = tx();
    this.skipVotes.clear();
    if (nextId) {
      this.embedErrorReports.delete(nextId);
      this.rearmAutoAdvanceTimer();
    } else {
      this.clearAutoAdvanceTimer();
    }

    this.broadcastState();

    if (finishStatus === 'ERROR_UNEMBEDDABLE') {
      this.broadcastToast(
        'warning',
        `Lagu "${skippedTitle}" diblokir embed YouTube — dilewati otomatis & kuota pengirim dikembalikan.`
      );
    } else if (!nextId && finishStatus === 'PLAYED') {
      this.broadcastToast('info', 'Semua lagu di antrean sudah selesai diputar!');
    }

    return this.getRoomSnapshot();
  }

  reportTrackMetadata(itemId: string, durationSec?: number, title?: string): void {
    const item = db.select().from(queueItems).where(eq(queueItems.id, itemId)).get();
    if (!item) return;

    const patch: Partial<typeof queueItems.$inferInsert> = {};
    if (
      typeof durationSec === 'number' &&
      Number.isFinite(durationSec) &&
      durationSec > 1 &&
      durationSec < 86400 &&
      (!item.durationSec || Math.abs(item.durationSec - Math.round(durationSec)) > 2)
    ) {
      patch.durationSec = Math.round(durationSec);
    }
    if (
      title &&
      title.trim().length > 0 &&
      item.title.startsWith('YouTube Video (')
    ) {
      patch.title = title.trim().slice(0, 200);
    }

    if (Object.keys(patch).length > 0) {
      db.update(queueItems).set(patch).where(eq(queueItems.id, itemId)).run();
      this.rearmAutoAdvanceTimer();
      this.broadcastState();
    }
  }

  reportTrackEnded(user: AuthUser, itemId: string): void {
    const active = this.getActiveSessionRow();
    if (
      !active ||
      active.playbackStatus !== 'PLAYING' ||
      active.currentItemId !== itemId ||
      !active.playbackStartedAtMs
    ) {
      return;
    }

    const item = db.select().from(queueItems).where(eq(queueItems.id, itemId)).get();
    if (!item) return;

    const elapsedSec = (Date.now() - active.playbackStartedAtMs) / 1000;
    const isHost = user.role === 'ADMIN' || user.role === 'HOST';

    // Host can finish track anytime after 2s; non-host reports accepted if elapsed matches known duration
    if (isHost && elapsedSec >= 2) {
      this.skipToNext('PLAYED');
      return;
    }

    if (item.durationSec && elapsedSec >= item.durationSec - 4) {
      this.skipToNext('PLAYED');
    }
  }

  reportEmbedError(user: AuthUser, itemId: string, errorCode: number): void {
    const active = this.getActiveSessionRow();
    if (!active || active.currentItemId !== itemId) return;

    // YouTube player error codes: 100 (not found/private), 101 & 150 (embed disabled)
    if (![100, 101, 150].includes(errorCode)) return;

    const isHost = user.role === 'ADMIN' || user.role === 'HOST';
    let reporters = this.embedErrorReports.get(itemId);
    if (!reporters) {
      reporters = new Set();
      this.embedErrorReports.set(itemId, reporters);
    }
    reporters.add(user.id);

    const anyHostOnline = Array.from(this.presence.values()).some(
      (p) => p.role === 'ADMIN' || p.role === 'HOST'
    );

    if (isHost || !anyHostOnline || reporters.size >= 2) {
      this.embedErrorReports.delete(itemId);
      this.skipToNext(
        'ERROR_UNEMBEDDABLE',
        `Video tidak mengizinkan embed YouTube (Kode ${errorCode}). Kuota dikembalikan.`
      );
    }
  }

  addChatMessage(
    user: AuthUser,
    rawMessage: string,
    rawImageUrl?: string | null,
    rawReplyToId?: string | null
  ): EnrichedChatMessage | null {
    const active = this.getActiveSessionRow();
    if (!active) return null;

    const text = (rawMessage || '').trim().slice(0, 500);
    const isLocalUpload =
      typeof rawImageUrl === 'string' &&
      /^\/api\/uploads\/[a-f0-9-]+\.(png|jpg|jpeg|webp|gif)$/.test(rawImageUrl);
    const isVerifiedGiphy =
      typeof rawImageUrl === 'string' &&
      rawImageUrl.length <= 500 &&
      !rawImageUrl.includes('..') &&
      /^https:\/\/media\d*\.giphy\.com\/media\/[a-zA-Z0-9_/.-]+\.(gif|webp)(\?[^#\s]*)?$/.test(
        rawImageUrl
      );
    const imageUrl = isLocalUpload || isVerifiedGiphy ? rawImageUrl : null;

    if (!text && !imageUrl) return null;

    let replyTo: ChatReplyPreview | null = null;
    if (typeof rawReplyToId === 'string' && rawReplyToId.trim().length > 0) {
      const targetRow = db
        .select({
          msg: chatMessages,
          userName: users.name,
        })
        .from(chatMessages)
        .innerJoin(users, eq(chatMessages.userId, users.id))
        .where(eq(chatMessages.id, rawReplyToId.trim()))
        .get();

      if (targetRow && targetRow.msg.sessionId === active.id) {
        replyTo = {
          id: targetRow.msg.id,
          userName: targetRow.userName,
          message: targetRow.msg.message.slice(0, 120),
          hasImage: Boolean(targetRow.msg.imageUrl),
        };
      }
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    db.insert(chatMessages)
      .values({
        id,
        sessionId: active.id,
        userId: user.id,
        message: text,
        imageUrl,
        replyToId: replyTo?.id || null,
        createdAt: now,
      })
      .run();

    const payload: EnrichedChatMessage = {
      id,
      sessionId: active.id,
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      message: text,
      imageUrl,
      replyTo,
      createdAt: now,
    };

    if (this.io) {
      this.io.emit('chat:message', payload);
    }
    return payload;
  }

  toggleSkipVote(user: AuthUser): { skipped: boolean; snapshot: RoomSnapshot } {
    const active = this.getActiveSessionRow();
    if (!active || !active.currentItemId || active.playbackStatus === 'IDLE') {
      const err = new Error('Belum ada lagu yang sedang diputar.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    if (this.skipVotes.has(user.id)) {
      this.skipVotes.delete(user.id);
      this.broadcastState();
      return { skipped: false, snapshot: this.getRoomSnapshot() };
    }

    this.skipVotes.add(user.id);
    const required = this.getSkipRequired(this.getOnlineUsers().length);

    if (this.skipVotes.size >= required) {
      const voteCount = this.skipVotes.size;
      const cur = db
        .select({ title: queueItems.title })
        .from(queueItems)
        .where(eq(queueItems.id, active.currentItemId))
        .get();
      const snapshot = this.skipToNext('SKIPPED');
      this.broadcastToast(
        'info',
        `Lagu "${cur?.title || 'saat ini'}" dilewati lewat Vote Skip (${voteCount}/${required}).`
      );
      return { skipped: true, snapshot };
    }

    this.broadcastState();
    return { skipped: false, snapshot: this.getRoomSnapshot() };
  }

  sendReaction(user: AuthUser, emoji: string): void {
    if (!ALLOWED_REACTION_EMOJIS.has(emoji) || !this.io) return;
    this.io.emit('room:reaction', {
      id: crypto.randomUUID(),
      emoji,
      userId: user.id,
      userName: user.name,
      at: Date.now(),
    });
  }
}

export const roomManager = new RoomManager();
